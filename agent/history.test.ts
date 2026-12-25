import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { systemctlShow } from "../test/systemctl.ts";
import type { GameStatus } from "./game-status.ts";
import { History } from "./history.ts";
import type { MetricsRange } from "./minecraft-server.ts";
import { RealServer } from "./real-server.ts";
import type { Usage } from "./usage.ts";

const S = 1000;
const MIN = 60 * S;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 0, 31, 12);
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 2, maxPlayers: 20, names: [] };
const GROUP = "/system.slice/minecraft.service";
const service = (activeAt: number) => systemctlShow("prendido", { startedAt: activeAt, activeAt }) + `ControlGroup=${GROUP}\n`;

/** Una carpeta para la base, que sobrevive a los reinicios del agente dentro de un test. */
function dataDir(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "history.sqlite");
}

type World = { now: number; service: string; game: GameStatus | null; memoryMb: number; cpu: number; cpuUsec: number };

/**
 * Un agente que mira un server de verdad y guarda su historial en `path`. El reloj, systemd, el juego y lo que gasta
 * el servicio los controla el test: `cpu` es el porcentaje de procesador que va a medir.
 */
async function watchHistory(t: TestContext, path: string, start = T0, initially: Partial<World> = {}) {
  const world: World = { now: start, service: service(T0 - HOUR), game: GAME, memoryMb: 2048, cpu: 10, cpuUsec: 0, ...initially };
  const warnings: string[] = [];
  let history: History | null = null;
  try {
    history = History.open(path, () => world.now);
  } catch (error) {
    warnings.push((error as Error).message);
  }
  const server = new RealServer({
    showService: async () => world.service,
    askGame: async () => world.game,
    usage: async (): Promise<Usage> => ({ memoryBytes: world.memoryMb * 1024 * 1024, cpuUsec: world.cpuUsec }),
    cpus: 1,
    history,
    warn: (message) => warnings.push(message),
    now: () => world.now,
  });
  t.after(() => history?.close());
  await server.look();
  await server.measureUsage();
  const { socketPath } = await serve(t, server);
  /** Pasa el tiempo de a 2 segundos, como mira el agente, con el server gastando lo que diga `world`. */
  const run = async (elapsed: number, changes: Partial<World> = {}) => {
    Object.assign(world, changes);
    for (let passed = 0; passed < elapsed; passed += 2 * S) {
      world.now += 2 * S;
      world.cpuUsec += world.cpu * 1000 * 2 * S / 100;
      await server.look();
      await server.measureUsage();
    }
  };
  return {
    server,
    world,
    warnings,
    run,
    /** Apaga el agente como lo apaga `main.ts`. */
    close: () => {
      server.close();
      history?.close();
    },
    socketPath,
    samples: async (range: MetricsRange = "1h") => (await ask(socketPath, "metrics.history", { range })).data as { at: number; tps: number | null; memoryMb: number; cpuPercent: number; players: number; span?: number }[],
    activity: async () => (await ask(socketPath, "activity.list")).data.map(({ kind, at }: { kind: string; at: number }) => [kind, at - T0]) as [string, number][],
  };
}

test("los gráficos chicos y la actividad siguen ahí después de reiniciar el agente", async (t) => {
  const path = dataDir(t);
  const first = await watchHistory(t, path);
  await first.run(10 * MIN);
  await first.run(2 * MIN, { service: systemctlShow("apagado pedido", { endedAt: T0 + 10 * MIN }, { NRestarts: 0 }) + `ControlGroup=${GROUP}\n`, game: null });
  await first.run(1 * MIN, { service: systemctlShow("apagado") });
  const before = await first.samples();
  first.close();

  const second = await watchHistory(t, path, T0 + 15 * MIN);
  const after = await second.samples();
  assert.ok(after.length >= 9, `${after.length} muestras`);
  assert.ok(after.every(({ at }) => at >= T0 && at <= T0 + 11 * MIN));
  assert.equal(after.at(-1)!.memoryMb, before.at(-1)!.memoryMb);
  assert.deepEqual(await second.activity(), [["stopped", 12 * MIN + 2 * S]]);
});

test("cada minuto se guarda con sus peores valores, y apagado queda un hueco", async (t) => {
  const path = dataDir(t);
  const watched = await watchHistory(t, path);
  await watched.run(MIN - 2 * S);
  // Un pico de procesador en el medio del segundo minuto.
  await watched.run(20 * S, { cpu: 10 });
  await watched.run(4 * S, { cpu: 95 });
  await watched.run(MIN, { cpu: 10 });
  await watched.run(10 * MIN, { service: systemctlShow("apagado"), game: null });
  await watched.run(3 * MIN, { service: service(T0 + 12 * MIN), game: GAME });
  watched.close();
  const stored = History.open(path, () => T0 + 20 * MIN);
  t.after(() => stored.close());
  const minutes = stored.samples("1h");
  // Apagado desde el minuto 2 hasta el 12: ahí no hay nada guardado, ni siquiera ceros.
  assert.deepEqual(minutes.map(({ at }) => (at - T0) / MIN), [0, 1, 2, 12, 13, 14, 15]);
  assert.equal(minutes[1]!.cpuPercent, 95);
  assert.ok(minutes.every(({ span }) => span === MIN));
});

test("un reinicio del agente a mitad de minuto no pierde lo medido ni pisa los peores valores", async (t) => {
  const path = dataDir(t);
  const first = await watchHistory(t, path);
  await first.run(MIN + 20 * S);
  await first.run(10 * S, { cpu: 95 });
  first.close();
  const second = await watchHistory(t, path, T0 + MIN + 40 * S);
  await second.run(MIN, { cpu: 10 });
  // En la última hora, lo medido desde que volvió tapa ese minuto: el resumen de 24 horas muestra lo guardado.
  const [point] = await second.samples("24h");
  assert.deepEqual([point!.at, point!.cpuPercent], [T0, 95]);
});

test("si el agente se reinicia con el server prendido, no anota otro arranque", async (t) => {
  const path = dataDir(t);
  const first = await watchHistory(t, path);
  await first.run(10 * S, { service: systemctlShow("apagado"), game: null });
  await first.run(MIN, { service: service(T0 + 10 * S), game: GAME });
  const seen = await first.activity();
  assert.deepEqual(seen.map(([kind]) => kind), ["stopped", "started"]);
  first.close();
  // Al volver, el juego tarda en contestar la primera vez.
  const second = await watchHistory(t, path, T0 + 2 * MIN, { service: service(T0 + 10 * S), game: null });
  await second.run(4 * S, { game: GAME });
  assert.deepEqual(await second.activity(), seen);
});

test("si el juego deja de contestar, se sigue guardando lo que gasta, sin TPS", async (t) => {
  const path = dataDir(t);
  const watched = await watchHistory(t, path);
  await watched.run(MIN);
  await watched.run(2 * MIN, { game: null, cpu: 100 });
  assert.equal((await ask(watched.socketPath, "server.status")).data.problem, "not_responding");
  const last = (await watched.samples()).at(-1)!;
  assert.deepEqual([last.at, last.cpuPercent, last.tps], [watched.world.now, 100, null]);
});

/** Una base con muestras inventadas, una por minuto, escritas como las escribe el agente. */
function fill(path: string, from: number, minutes: number, sample: (at: number) => { tps?: number | null; cpuPercent?: number } = () => ({})) {
  let now = from;
  const history = History.open(path, () => now);
  for (let i = 0; i < minutes; i++, now += MIN) history.addMinute({ at: now, tps: 20, memoryMb: 2048, cpuPercent: 10, players: 1, ...sample(now) });
  return { history, now: () => now };
}

test("al resumir para un período largo se conservan el TPS más bajo y el procesador más alto", async (t) => {
  const path = dataDir(t);
  const { history } = fill(path, T0, 4 * 60, (at) => (at === T0 + 90 * MIN ? { tps: 12.5, cpuPercent: 80 } : at === T0 + 91 * MIN ? { tps: null } : {}));
  t.after(() => history.close());
  const [point] = history.samples("30d");
  assert.deepEqual(point, { at: T0, tps: 12.5, memoryMb: 2048, cpuPercent: 80, players: 1, span: 4 * HOUR });
  assert.deepEqual(history.samples("24h").map(({ span }) => span), Array(48).fill(5 * MIN));
});

test("lo que tiene más de 30 días se borra, y el archivo deja de crecer", async (t) => {
  const path = dataDir(t);
  const { history, now } = fill(path, T0, 31 * 24 * 60);
  const full = statSync(path).size;
  history.close();
  const more = fill(path, now(), 29 * 24 * 60);
  t.after(() => more.history.close());
  assert.ok(statSync(path).size <= full, `${statSync(path).size} > ${full}`);
  const kept = more.history.samples("30d");
  assert.ok(kept[0]!.at >= more.now() - 30 * DAY - 4 * HOUR);
});

test("pedir 30 días tarda menos de 100 ms", async (t) => {
  const path = dataDir(t);
  const { history, now } = fill(path, T0, 30 * 24 * 60);
  history.close();
  const watched = await watchHistory(t, path, now());
  for (const range of ["30d", "7d", "24h", "1h"] as const) {
    const started = performance.now();
    const samples = await watched.samples(range);
    const took = performance.now() - started;
    t.diagnostic(`${range}: ${samples.length} puntos en ${took.toFixed(1)} ms`);
    assert.ok(took < 100, `${range} tardó ${took} ms`);
  }
});

test("un corte de golpe mientras escribe no daña la base", async (t) => {
  const path = dataDir(t);
  // Un proceso que escribe sin parar y se corta de golpe, varias veces.
  const writer = `
    import { History } from ${JSON.stringify(new URL("history.ts", import.meta.url).pathname)};
    let now = ${T0};
    const history = History.open(${JSON.stringify(path)}, () => now);
    for (;;) { now += ${MIN}; history.addMinute({ at: now, tps: 20, memoryMb: 2048, cpuPercent: 10, players: 1 }); history.addActivity({ id: now, at: now, kind: "join", player: "MateAmargo" }); }
  `;
  for (let i = 0; i < 5; i++) {
    const child = spawn(process.execPath, ["--input-type=module", "-e", writer], { stdio: "ignore" });
    const exited = new Promise((resolve) => child.once("exit", resolve));
    await new Promise((resolve) => setTimeout(resolve, 300 + i * 50));
    child.kill("SIGKILL");
    assert.equal(await exited, null, "terminó antes del corte");
  }
  const history = History.open(path, () => T0 + 30 * DAY);
  t.after(() => history.close());
  assert.ok(history.samples("30d").length > 0);
});

test("si la base está dañada, el agente sigue andando sin historial y lo avisa", async (t) => {
  const path = dataDir(t);
  writeFileSync(path, "esto no es una base de datos ".repeat(200));
  const watched = await watchHistory(t, path);
  await watched.run(2 * MIN);
  assert.match(watched.warnings.join("\n"), /base del historial/);
  assert.ok((await watched.samples()).length > 0, "sin las muestras de la última hora");
  assert.equal((await ask(watched.socketPath, "server.status")).data.state, "running");
});

// Como root se puede escribir igual en un archivo de solo lectura.
test("si no puede escribir, por ejemplo sin espacio, sigue andando y lo avisa una vez", { skip: process.getuid?.() === 0 }, async (t) => {
  const path = dataDir(t);
  History.open(path).close();
  chmodSync(path, 0o444);
  const watched = await watchHistory(t, path);
  await watched.run(5 * MIN);
  assert.equal(watched.warnings.length, 1);
  assert.match(watched.warnings[0]!, /No se puede guardar el historial/);
  assert.ok((await watched.samples()).length > 0);
});
