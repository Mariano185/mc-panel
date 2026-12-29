import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { systemctlShow } from "../test/systemctl.ts";
import type { GameStatus } from "./game-status.ts";
import { History } from "./history.ts";
import type { ActivityItem, HistoryRange, MetricsSample, UsageHistory } from "./minecraft-server.ts";
import { RealServer } from "./real-server.ts";
import { parseService } from "./systemd.ts";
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
    service: async () => parseService(world.service),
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
    /** Las muestras de la última hora. */
    samples: async () => (await ask(socketPath, "metrics.recent")).data as MetricsSample[],
    history: async (range: HistoryRange) => (await ask(socketPath, "metrics.history", { range })).data as UsageHistory,
    activity: async () => (await ask(socketPath, "activity.list")).data.map(({ kind, at }: { kind: string; at: number }) => [kind, at - T0]) as [string, number][],
  };
}

test("los gráficos chicos y la bitácora siguen ahí después de reiniciar el agente", async (t) => {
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

/** Hace algo con la base como la versión 0.2.0, que solo conocía las tablas de entonces. */
function asBefore<T>(path: string, use: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, player TEXT); CREATE INDEX IF NOT EXISTS activity_at ON activity (at);");
  try {
    return use(db);
  } finally {
    db.close();
  }
}

/** Anota algo como la versión 0.2.0: con el número que sigue al último que conocía. */
const noteAsBefore = (path: string, at: number, kind: string, player: string | null = null) =>
  asBefore(path, (db) => {
    const { last } = db.prepare("SELECT COALESCE(MAX(id), 0) AS last FROM activity").get() as { last: number };
    db.prepare("INSERT OR REPLACE INTO activity VALUES (?, ?, ?, ?)").run(last + 1, at, kind, player);
  });

test("lo que se hizo desde el panel se guarda, y se puede volver a la versión anterior sin perder nada", async (t) => {
  const path = dataDir(t);
  noteAsBefore(path, T0 - 9 * MIN, "started");
  noteAsBefore(path, T0 - 8 * MIN, "join", "ElZorro");
  const save = (...items: ActivityItem[]) => {
    const history = History.open(path, () => T0);
    items.forEach((item) => history.addActivity(item));
    history.close();
  };
  const ban = { id: 3, at: T0 - 7 * MIN, kind: "ban", player: "ElZorro", withIp: true, by: "MateAmargo" } as const;
  const stop = { id: 5, at: T0 - 5 * MIN, kind: "stop", by: "TintaRoja" } as const;
  save(ban, { id: 4, at: T0 - 6 * MIN, kind: "leave", player: "ElZorro" }, stop);

  const seen = async () => {
    const watched = await watchHistory(t, path, T0);
    const { items } = (await ask(watched.socketPath, "activity.page")).data as { items: ActivityItem[] };
    watched.close();
    return items;
  };
  const kinds = ["started", "join", "ban", "leave", "stop"];
  const items = await seen();
  assert.deepEqual(items.map(({ kind }) => kind), kinds);
  assert.deepEqual([items[2], items[4]], [ban, stop]);

  // La anterior la abre, no ve lo que no entiende, y sigue anotando.
  noteAsBefore(path, T0 - 4 * MIN, "stopped");
  noteAsBefore(path, T0 - 3 * MIN, "started");
  assert.deepEqual(asBefore(path, (db) => db.prepare("SELECT kind FROM activity ORDER BY id").all().map(({ kind }) => kind)), ["started", "join", "leave", "stopped", "started"]);
  // Al actualizar de nuevo está todo, en orden y con números distintos, aunque la anterior haya repetido alguno.
  const again = await seen();
  assert.deepEqual(again.map(({ kind }) => kind), [...kinds, "stopped", "started"]);
  assert.ok(again.every(({ id }, i) => i === 0 || id > again[i - 1]!.id));
  assert.deepEqual(await seen(), again);

  // Lo mismo si no repite ninguno pero los pone antes de lo que no conoce.
  save({ id: T0, at: T0 - 2 * MIN, kind: "join", player: "ElZorro" }, { id: T0 + 50, at: T0 - MIN, kind: "stop", by: "MateAmargo" });
  noteAsBefore(path, T0 + 5 * MIN, "crashed");
  assert.deepEqual((await seen()).slice(-3).map(({ kind }) => kind), ["join", "stop", "crashed"]);
});

test("lo que se hizo desde el panel también se borra a los 30 días", async (t) => {
  const history = History.open(dataDir(t), () => T0);
  t.after(() => history.close());
  history.addActivity({ id: 1, at: T0 - 30 * DAY - MIN, kind: "stop", by: "MateAmargo" });
  history.addActivity({ id: 2, at: T0 - 29 * DAY, kind: "start", by: "MateAmargo" });
  history.addMinute({ at: T0, tps: 20, memoryMb: 2048, cpuPercent: 10, players: 0 });
  assert.deepEqual([...history.activity()].map(({ id }) => id), [2]);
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
  const later = await watchHistory(t, path, T0 + 20 * MIN);
  const minutes = await later.samples();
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
  const { points } = await second.history("24h");
  assert.deepEqual([points[0]!.at, points[0]!.cpuPercent], [T0, 95]);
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

type Minute = Partial<Omit<MetricsSample, "at">>;
const COMMON = { tps: 20, memoryMb: 2048, cpuPercent: 10, players: 1 };

/** Una base con un minuto inventado atrás del otro, escritos como los escribe el agente. Donde `sample` da null no se guarda nada. */
function fill(path: string, from: number, minutes: number, sample: (minute: number) => Minute | null = () => ({})) {
  let now = from;
  const history = History.open(path, () => now);
  for (let i = 0; i < minutes; i++, now += MIN) {
    const changes = sample(i);
    if (changes) history.addMinute({ at: now, ...COMMON, ...changes });
  }
  history.close();
  return now;
}

/** El historial de un período, pedido por el socket a un agente que mira un server de verdad. `now` es la hora de ese agente. */
async function historyOf(t: TestContext, path: string, now: number, range: HistoryRange) {
  const watched = await watchHistory(t, path, now);
  return watched.history(range);
}

/** De cuándo a cuándo va cada punto, en minutos desde T0. */
const spans = ({ points }: UsageHistory) => points.map(({ at, span }) => [(at - T0) / MIN, (at + span - T0) / MIN]);

test("cada punto resume un tramo y conserva el TPS más bajo y lo más alto de lo demás", async (t) => {
  const path = dataDir(t);
  const now = fill(path, T0, 8 * 60, (minute) => (minute === 90 ? { tps: 12.5, cpuPercent: 80 } : minute === 100 ? { memoryMb: 3000, players: 4 } : {}));
  const month = await historyOf(t, path, now, "30d");
  assert.deepEqual(month.points, [
    { at: T0, tps: 12.5, memoryMb: 3000, cpuPercent: 80, players: 4, span: 4 * HOUR },
    { at: T0 + 4 * HOUR, ...COMMON, span: 4 * HOUR },
  ]);
  assert.deepEqual([month.range, month.from, month.to, month.since], ["30d", now - 30 * DAY, now, T0]);
  assert.deepEqual((await historyOf(t, path, now, "7d")).points.map(({ span }) => span), Array(8).fill(HOUR));
  assert.deepEqual((await historyOf(t, path, now, "24h")).points.map(({ span }) => span), Array(96).fill(5 * MIN));
});

test("al resumir, un hueco no se tapa aunque sea de un minuto y quede adentro de un tramo", async (t) => {
  const path = dataDir(t);
  // Apagado de los minutos 30 a 49, y un minuto solo que falta.
  const now = fill(path, T0, 6 * 60, (minute) => ((minute >= 30 && minute < 50) || minute === 300 ? null : {}));
  assert.deepEqual(spans(await historyOf(t, path, now, "30d")), [[0, 30], [50, 240], [240, 300], [301, 360]]);
  const day = spans(await historyOf(t, path, now, "24h"));
  assert.deepEqual(day.slice(5, 8), [[25, 30], [50, 55], [55, 60]]);
  assert.deepEqual(day.slice(-13, -11), [[295, 300], [301, 305]]);
});

test("al resumir, un rato sin TPS tampoco se tapa, y lo demás se sigue viendo", async (t) => {
  const path = dataDir(t);
  const now = fill(path, T0, 60, (minute) => (minute >= 10 && minute < 20 ? { tps: null, cpuPercent: 90 } : {}));
  const week = await historyOf(t, path, now, "7d");
  assert.deepEqual(spans(week), [[0, 10], [10, 20], [20, 60]]);
  assert.deepEqual(week.points.map(({ tps, cpuPercent }) => [tps, cpuPercent]), [[20, 10], [null, 90], [20, 10]]);
});

test("una muestra suelta queda como un punto de un minuto", async (t) => {
  const path = dataDir(t);
  const now = fill(path, T0, 60, (minute) => (minute === 7 ? { players: 3 } : null));
  for (const range of ["24h", "7d", "30d"] as const) assert.deepEqual(spans(await historyOf(t, path, now, range)), [[7, 8]], range);
});

test("el promedio cuenta cada minuto medido y no los huecos, y el peor momento es el minuto exacto", async (t) => {
  const path = dataDir(t);
  const minutes: Record<number, Minute | null> = {
    0: { tps: 20, memoryMb: 1000, cpuPercent: 10, players: 0 },
    1: { tps: 14, memoryMb: 3000, cpuPercent: 40, players: 2 },
    // Los 20 minutos que siguen estuvo apagado. Después volvió, sin TPS.
    22: { tps: null, memoryMb: 2000, cpuPercent: 70, players: 1 },
    23: { tps: 17, memoryMb: 2000, cpuPercent: 0, players: 2 },
  };
  const now = fill(path, T0, 24, (minute) => minutes[minute] ?? null);
  for (const range of ["24h", "7d", "30d"] as const) {
    assert.deepEqual((await historyOf(t, path, now, range)).summary, {
      tps: { average: 17, worst: { value: 14, at: T0 + MIN } },
      memoryMb: { average: 2000, worst: { value: 3000, at: T0 + MIN } },
      cpuPercent: { average: 30, worst: { value: 70, at: T0 + 22 * MIN } },
      // Si se repite, la última vez.
      players: { average: 1.25, worst: { value: 2, at: T0 + 23 * MIN } },
    }, range);
  }
});

test("lo que nunca se midió no tiene promedio ni peor momento", async (t) => {
  const path = dataDir(t);
  assert.deepEqual(await historyOf(t, path, T0, "24h"), {
    range: "24h", from: T0 - DAY, to: T0, since: null, points: [], summary: { tps: null, memoryMb: null, cpuPercent: null, players: null },
  });
  const now = fill(path, T0, 10, () => ({ tps: null }));
  const { summary } = await historyOf(t, path, now, "24h");
  assert.equal(summary.tps, null);
  assert.equal(summary.players!.average, 1);
});

test("lo de antes del período no se cuenta, pero sí se sabe desde cuándo hay historial", async (t) => {
  const path = dataDir(t);
  fill(path, T0, 60, () => ({ tps: 5 }));
  const now = fill(path, T0 + 3 * DAY, 60);
  const day = await historyOf(t, path, now, "24h");
  assert.deepEqual([day.since, day.points[0]!.at, day.summary.tps!.worst.value], [T0, T0 + 3 * DAY, 20]);
  assert.equal((await historyOf(t, path, now, "7d")).summary.tps!.worst.value, 5);
});

test("sin una base donde guardarlo no inventa un historial: dice que no se puede", async (t) => {
  const path = dataDir(t);
  writeFileSync(path, "esto no es una base de datos ".repeat(200));
  const watched = await watchHistory(t, path);
  await watched.run(2 * MIN);
  const { ok, error } = await ask(watched.socketPath, "metrics.history", { range: "24h" });
  assert.deepEqual([ok, error.code], [false, "invalid_state"]);
  assert.match(error.message, /historial/);
});

test("lo que tiene más de 30 días se borra, y el archivo deja de crecer", async (t) => {
  const path = dataDir(t);
  const middle = fill(path, T0, 31 * 24 * 60);
  const full = statSync(path).size;
  const now = fill(path, middle, 29 * 24 * 60);
  assert.ok(statSync(path).size <= full, `${statSync(path).size} > ${full}`);
  const { since } = await historyOf(t, path, now, "30d");
  assert.ok(since! >= now - 30 * DAY - 2 * MIN);
});

test("si se apaga a cada rato, los puntos no se multiplican, y el que junta huecos dice qué medidas los tienen", async (t) => {
  const path = dataDir(t);
  // Un día entero en que se cae cada tres minutos, uno en que solo el TPS va y viene, y uno normal.
  const now = fill(path, T0, 3 * 24 * 60, (minute) => {
    if (minute < 24 * 60) return minute % 3 === 2 ? null : minute === 700 ? { tps: 3 } : {};
    return minute < 2 * 24 * 60 && minute % 2 === 0 ? { tps: null } : {};
  });
  const { points, summary } = await historyOf(t, path, now, "30d");
  const inStep = (step: number) => points.filter(({ at }) => at >= T0 + step * 4 * HOUR && at < T0 + (step + 1) * 4 * HOUR);
  for (let step = 0; step < 12; step++) {
    const pieces = inStep(step);
    assert.equal(pieces.length, 12);
    // Lo que se pudo medir siempre no tiene huecos, aunque el TPS sí.
    const holes = step < 6 ? ["tps", "memoryMb", "cpuPercent", "players"] : ["tps"];
    assert.deepEqual(pieces.map((point) => point.holes), [...Array(11).fill(undefined), holes]);
    // Entre todos llegan hasta el final del tramo.
    const { at, span } = pieces.at(-1)!;
    assert.ok(T0 + (step + 1) * 4 * HOUR - (at + span) <= MIN);
  }
  assert.ok(points.slice(-6).every(({ span, holes }) => span === 4 * HOUR && !holes));
  // El peor momento está, y es el mismo.
  assert.equal(Math.min(...points.map(({ tps }) => tps ?? 20)), 3);
  assert.equal(summary.tps!.worst.at, T0 + 700 * MIN);
});

test("si primero falta solo el TPS y después todo, el punto que los junta tiene huecos en todas las medidas", async (t) => {
  const path = dataDir(t);
  const now = fill(path, T0, 4 * 60, (minute) => (minute === 200 ? null : minute % 2 === 0 ? { tps: null } : {}));
  const { points } = await historyOf(t, path, now, "30d");
  assert.deepEqual(points.at(-1)!.holes, ["tps", "memoryMb", "cpuPercent", "players"]);
});

test("pedir 30 días tarda menos de 100 ms, aunque se haya apagado a cada rato", async (t) => {
  const steady = dataDir(t);
  const watched = await watchHistory(t, steady, fill(steady, T0, 30 * 24 * 60));
  const broken = dataDir(t);
  const cut = await watchHistory(t, broken, fill(broken, T0, 30 * 24 * 60, (minute) => (minute % 3 === 0 ? null : {})));
  for (const [name, agent] of [["seguido", watched], ["cortado", cut]] as const) {
    for (const range of ["30d", "7d", "24h"] as const) {
      const started = performance.now();
      const { points } = await agent.history(range);
      const took = performance.now() - started;
      t.diagnostic(`${name}, ${range}: ${points.length} puntos en ${took.toFixed(1)} ms`);
      assert.ok(took < 100, `${range} tardó ${took} ms`);
    }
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
  const { since } = await historyOf(t, path, T0 + 30 * DAY, "30d");
  assert.ok(since !== null);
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
