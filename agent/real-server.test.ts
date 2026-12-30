import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ask, serve, statusOf } from "../test/agent.ts";
import { systemctlShow } from "../test/systemctl.ts";
import type { GameStatus } from "./game-status.ts";
import type { ServerEvent } from "./minecraft-server.ts";
import { RealServer } from "./real-server.ts";
import { parseService } from "./systemd.ts";

const S = 1000;
const MIN = 60 * S;
/** La hora en que empieza cada test. */
const T0 = Date.UTC(2026, 0, 31, 12);
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 2, maxPlayers: 20, names: [] };

/** Mira un server de verdad del que se controla todo: qué dice systemd, qué contesta el juego y qué hora es. */
async function watch(t: TestContext, first: { service: string | Error; game?: GameStatus | null }) {
  const world = { game: null as GameStatus | null, ...first, now: T0 };
  const server = new RealServer({
    service: async () => {
      if (world.service instanceof Error) throw world.service;
      return parseService(world.service);
    },
    askGame: async () => world.game,
    now: () => world.now,
  });
  await server.look();
  const { socketPath } = await serve(t, server);
  const status = () => statusOf(socketPath);
  return {
    server,
    socketPath,
    status,
    /** Pasa el tiempo, cambia algo por fuera y el agente vuelve a mirar. */
    after: async (elapsed: number, changes: { service?: string | Error; game?: GameStatus | null } = {}) => {
      Object.assign(world, changes, { now: world.now + elapsed });
      await server.look();
      return status();
    },
    pass: (elapsed: number) => void (world.now += elapsed),
    activity: async () => (await ask(socketPath, "activity.list")).data.map(({ kind, at }: { kind: string; at: number }) => [kind, at - T0]) as [string, number][],
  };
}

const RUNNING = systemctlShow("prendido", { startedAt: T0 - 60 * MIN, activeAt: T0 - 60 * MIN });
const running = { service: RUNNING, game: GAME };

test("un server que ya estaba prendido", async (t) => {
  const { status, activity } = await watch(t, running);
  assert.deepEqual(await status(), {
    state: "running", now: T0, since: T0 - 60 * MIN, problem: null, crashedAt: null, shutdown: null,
    version: "Paper 26.4", playersOnline: 2, unnamedOnline: 0, maxPlayers: 20, memoryLimitMb: null, stopLimitMs: 3 * MIN, simulated: false, readOnly: true, plugin: "missing",
  });
  assert.deepEqual(await activity(), []);
});

test("un arranque hecho por fuera: prendiendo hasta que el juego contesta", async (t) => {
  const { status, after, activity } = await watch(t, { service: systemctlShow("nunca se prendió") });
  const off = await status();
  assert.deepEqual([off.state, off.since, off.version, off.playersOnline], ["stopped", T0, null, 0]);

  const service = systemctlShow("prendido", { startedAt: T0 + 9 * S, activeAt: T0 + 9 * S });
  const starting = await after(10 * S, { service });
  assert.deepEqual([starting.state, starting.since], ["starting", T0 + 9 * S]);
  assert.equal((await after(40 * S)).state, "starting");
  const on = await after(2 * S, { game: GAME });
  assert.deepEqual([on.state, on.since, on.playersOnline], ["running", T0 + 52 * S, 2]);
  assert.equal((await after(2 * S)).since, T0 + 52 * S);
  assert.deepEqual(await activity(), [["started", 52 * S]]);
});

test("un apagado hecho por fuera: guardando hasta que el servicio termina", async (t) => {
  const { after, activity } = await watch(t, running);
  const times = { startedAt: T0 - 60 * MIN, activeAt: T0 - 60 * MIN, endedAt: T0 + 5 * S };
  const stopping = await after(6 * S, { service: systemctlShow("apagado pedido", times, { NRestarts: 0 }), game: null });
  assert.deepEqual([stopping.state, stopping.since, stopping.playersOnline, stopping.maxPlayers], ["stopping", T0 + 5 * S, 0, 20]);
  // Al terminar, systemd puede olvidarse de las horas.
  const off = await after(20 * S, { service: systemctlShow("apagado") });
  assert.deepEqual([off.state, off.since, off.crashedAt], ["stopped", T0 + 26 * S, null]);
  assert.equal((await after(60 * S)).since, T0 + 26 * S);
  assert.deepEqual(await activity(), [["stopped", 26 * S]]);
});

test("un reinicio hecho por fuera no es una caída, ni siquiera si no se llegó a ver", async (t) => {
  const restarted = systemctlShow("prendido", { startedAt: T0 + 9 * S, activeAt: T0 + 9 * S, endedAt: T0 + 2 * S, offAt: T0 + 9 * S });
  const seen = await watch(t, running);
  await seen.after(4 * S, { service: systemctlShow("apagado pedido", { endedAt: T0 + 2 * S }, { NRestarts: 0 }), game: null });
  assert.equal((await seen.after(6 * S, { service: restarted })).state, "starting");
  assert.equal((await seen.after(30 * S, { game: GAME })).crashedAt, null);
  assert.deepEqual(await seen.activity(), [["stopped", 9 * S], ["started", 40 * S]]);

  const unseen = await watch(t, running);
  assert.equal((await unseen.after(40 * S, { service: restarted })).crashedAt, null);
  assert.deepEqual(await unseen.activity(), [["stopped", 9 * S], ["started", 40 * S]]);
});

const FELL = { startedAt: T0 + 5 * S, activeAt: T0 - 60 * MIN, endedAt: T0 + 4 * S, offAt: T0 + 5 * S };
const RETURNED = { ...FELL, activeAt: T0 + 20 * S };

test("si se cae y vuelve solo, queda anotado como caída", async (t) => {
  const { after, activity } = await watch(t, running);
  // El juego terminó solo, pero el servicio todavía no decidió si vuelve: recién después se sabe qué fue.
  assert.equal((await after(4 * S, { service: systemctlShow("terminó solo", { endedAt: T0 + 4 * S, activeAt: T0 - 60 * MIN }), game: null })).state, "running");
  const waiting = await after(2 * S, { service: systemctlShow("esperando para volver", FELL) });
  assert.deepEqual([waiting.state, waiting.since, waiting.crashedAt, waiting.playersOnline], ["starting", T0 + 5 * S, T0 + 4 * S, 0]);
  const starting = await after(16 * S, { service: systemctlShow("volvió solo", RETURNED) });
  assert.deepEqual([starting.state, starting.since, starting.crashedAt], ["starting", T0 + 5 * S, T0 + 4 * S]);
  const back = await after(30 * S, { game: GAME });
  assert.deepEqual([back.state, back.crashedAt], ["running", T0 + 4 * S]);
  assert.deepEqual(await activity(), [["crashed", 4 * S], ["started", 52 * S]]);

  // Apagarlo a mano borra el aviso.
  const stopping = await after(10 * S, { service: systemctlShow("apagado pedido", { ...RETURNED, endedAt: T0 + 60 * S }), game: null });
  assert.deepEqual([stopping.state, stopping.crashedAt], ["stopping", null]);
});

test("una caída se anota aunque el agente no la haya visto pasar", async (t) => {
  const { after, activity } = await watch(t, running);
  const back = await after(60 * S, { service: systemctlShow("volvió solo", RETURNED) });
  assert.deepEqual([back.state, back.crashedAt], ["running", T0 + 4 * S]);
  assert.deepEqual(await activity(), [["crashed", 4 * S], ["started", 60 * S]]);

  const late = await watch(t, { service: systemctlShow("volvió solo", RETURNED), game: GAME });
  assert.equal((await late.status()).crashedAt, T0 + 4 * S);
});

test("si termina solo y no vuelve, está apagado", async (t) => {
  const { after, activity } = await watch(t, running);
  await after(4 * S, { service: systemctlShow("terminó solo", { endedAt: T0 + 4 * S, activeAt: T0 - 60 * MIN }), game: null });
  assert.equal((await after(2 * S, { service: systemctlShow("apagado") })).state, "stopped");
  assert.deepEqual(await activity(), [["stopped", 6 * S]]);
});

test("un apagado pedido que termina con el código de Java no es una caída ni un problema", async (t) => {
  const { after, activity } = await watch(t, running);
  await after(0, { service: systemctlShow("apagado pedido", { endedAt: T0 }), game: null });
  const { state, crashedAt } = await after(9 * S, { service: systemctlShow("apagado con código 143", { offAt: T0 + 8 * S }) });
  assert.deepEqual([state, crashedAt], ["stopped", null]);
  assert.deepEqual(await activity(), [["stopped", 8 * S]]);
});

test("si no logra arrancar en 5 minutos queda con problemas, aunque el servicio siga probando", async (t) => {
  const { after, activity } = await watch(t, { service: systemctlShow("nunca se prendió") });
  let restarts = 0;
  let state = "";
  // Cada 20 segundos se corta y vuelve a probar.
  for (let at = 0; at <= 5 * MIN; at += 20 * S) {
    const times = { startedAt: T0 + at, activeAt: T0 + at, endedAt: T0 + at, offAt: T0 + at };
    ({ state } = await after(at && 18 * S, { service: systemctlShow("volvió solo", times, { NRestarts: restarts++ }) }));
    assert.equal(state, "starting", `a los ${at / S} segundos`);
    assert.equal((await after(2 * S, { service: systemctlShow("esperando para volver", times, { NRestarts: restarts }) })).state, at < 5 * MIN ? "starting" : "problem");
  }
  const failed = await after(20 * S);
  assert.deepEqual([failed.state, failed.problem, failed.since], ["problem", "start_failed", T0 + 5 * MIN]);
  assert.deepEqual(await activity(), [["start_failed", 5 * MIN]]);

  const late = await after(2 * S, { service: systemctlShow("volvió solo", { startedAt: T0 + 5 * MIN, activeAt: T0 + 5 * MIN }), game: GAME });
  assert.deepEqual([late.state, late.problem], ["running", null]);
});

test("si se cae después de un rato largo prendido, está volviendo a prender: no es que no logra arrancar", async (t) => {
  const { after, activity } = await watch(t, { service: systemctlShow("nunca se prendió") });
  await after(10 * S, { service: systemctlShow("prendido", { startedAt: T0 + 9 * S, activeAt: T0 + 9 * S }) });
  await after(50 * S, { game: GAME });
  const fell = { startedAt: T0 + 60 * MIN, activeAt: T0 + 9 * S, endedAt: T0 + 60 * MIN, offAt: T0 + 60 * MIN };
  const waiting = await after(59 * MIN + 2 * S, { service: systemctlShow("esperando para volver", fell), game: null });
  assert.deepEqual([waiting.state, waiting.since, waiting.crashedAt], ["starting", T0 + 60 * MIN, T0 + 60 * MIN]);
  assert.deepEqual(await activity(), [["started", 60 * S], ["crashed", 60 * MIN]]);
});

test("si sigue prendido pero el juego nunca contesta, no dice que no arrancó", async (t) => {
  const { after, activity } = await watch(t, { service: systemctlShow("nunca se prendió") });
  const service = systemctlShow("prendido", { startedAt: T0, activeAt: T0 });
  assert.equal((await after(5 * MIN, { service })).state, "starting");
  const silent = await after(2 * S);
  assert.deepEqual([silent.state, silent.problem, silent.since], ["problem", "not_responding", T0 + 5 * MIN]);
  await after(2 * S);
  assert.deepEqual(await activity(), [["not_responding", 5 * MIN]]);

  // También si el agente recién llega, por ejemplo con el puerto mal puesto.
  const late = await watch(t, { service: RUNNING });
  assert.equal((await late.status()).problem, "not_responding");
  assert.equal((await late.after(2 * S, { game: GAME })).state, "running");
});

test("si el servicio se rinde, no logró arrancar", async (t) => {
  const { after, activity } = await watch(t, { service: systemctlShow("nunca se prendió") });
  const { state, problem, since } = await after(10 * S, { service: systemctlShow("no arranca", { startedAt: T0, activeAt: T0, endedAt: T0 + S, offAt: T0 + 2 * S }) });
  assert.deepEqual([state, problem, since], ["problem", "start_failed", T0 + 2 * S]);
  assert.deepEqual(await activity(), [["start_failed", 2 * S]]);
});

test("un apagado queda con problemas cuando vence dos veces el tiempo del servicio, no antes", async (t) => {
  const { after, activity } = await watch(t, running);
  const service = (sample: string, others = {}) => systemctlShow(sample, { endedAt: T0, offAt: T0 + 3 * MIN }, { TimeoutStopUSec: "1min 30s", ...others });
  await after(0, { service: service("apagado pedido"), game: null });
  assert.equal((await after(89 * S)).state, "stopping");
  assert.equal((await after(3 * S, { service: service("apagado que se pasó una vez") })).state, "stopping");
  assert.equal((await after(88 * S)).state, "stopping");
  const stuck = await after(30 * S);
  assert.deepEqual([stuck.state, stuck.problem], ["problem", "stop_stuck"]);

  const forced = await after(2 * S, { service: service("cortado a la fuerza") });
  assert.deepEqual([forced.state, forced.problem, forced.crashedAt], ["problem", "stop_forced", null]);
  assert.deepEqual((await activity()).map(([kind]) => kind), ["stop_stuck", "stop_forced"]);
});

test("si el sistema lo corta a la fuerza apenas vence, no pasa por trabado", async (t) => {
  const { after, activity } = await watch(t, running);
  await after(0, { service: systemctlShow("apagado pedido", { endedAt: T0 }), game: null });
  assert.equal((await after(3 * MIN + S)).state, "stopping");
  assert.equal((await after(2 * S, { service: systemctlShow("cortado a la fuerza", { endedAt: T0, offAt: T0 + 3 * MIN + 2 * S }) })).problem, "stop_forced");
  assert.deepEqual(await activity(), [["stop_forced", 3 * MIN + 2 * S]]);
});

test("un apagado sin límite de tiempo nunca se da por trabado", async (t) => {
  const { after } = await watch(t, running);
  const { stopLimitMs } = await after(0, { service: systemctlShow("apagado pedido", { endedAt: T0 }, { TimeoutStopUSec: "infinity" }), game: null });
  assert.equal(stopLimitMs, null);
  assert.equal((await after(600 * MIN)).state, "stopping");
});

test("un rato sin contestar no cambia nada; si sigue, queda con problemas", async (t) => {
  const { after, activity } = await watch(t, running);
  await after(2 * S);
  const quiet = await after(20 * S, { game: null });
  assert.deepEqual([quiet.state, quiet.playersOnline], ["running", 2]);
  const { state, problem, since } = await after(20 * S);
  assert.deepEqual([state, problem, since], ["problem", "not_responding", T0 + 2 * S]);
  assert.equal((await after(60 * S)).since, T0 + 2 * S);
  const back = await after(2 * S, { game: GAME });
  assert.deepEqual([back.state, back.since], ["running", T0 - 60 * MIN]);
  assert.deepEqual(await activity(), [["not_responding", 2 * S]]);
});

test("si systemd no contesta conserva lo último un rato, y después avisa que no sabe", async (t) => {
  const { server, status, after, pass, socketPath } = await watch(t, running);
  await assert.rejects(after(10 * S, { service: new Error("systemd no contesta") }), /no contesta/);
  assert.equal((await status()).state, "running");
  pass(30 * S);
  await assert.rejects(server.look());
  assert.equal((await ask(socketPath, "server.status")).error.code, "internal");
  assert.equal((await after(S, { service: RUNNING })).state, "running");
});

test("lo que no se entiende de systemd no se adivina", async (t) => {
  const { after } = await watch(t, running);
  for (const service of ["", "hola", RUNNING.replace("active", "bailando"), RUNNING.replace("1min 30s", "un rato"), RUNNING.replace("@", ""), RUNNING.replace(/^Job=.*$/m, "")]) {
    await assert.rejects(after(S, { service }), /systemctl/, service);
  }
  await assert.rejects(after(S, { service: systemctlShow("no existe") }), /no existe/);
});

test("entiende los tiempos como los escribe systemd", async (t) => {
  for (const [text, ms] of [["3min", 3 * MIN], ["1min 30s", 90 * S], ["5min 50s", 350 * S], ["1h 2min 3s", 3723 * S], ["1.500s", 1500], ["500ms", 500], ["1d", 1440 * MIN]] as const) {
    const { status } = await watch(t, { ...running, service: systemctlShow("prendido", {}, { TimeoutStopUSec: text }) });
    assert.equal((await status()).stopLimitMs, 2 * ms, text);
  }
});

test("avisa solo cuando algo cambia", async (t) => {
  const { server, after } = await watch(t, running);
  const events: ServerEvent[] = [];
  const unsubscribe = server.subscribe((event) => events.push(event));
  await after(2 * S);
  assert.equal(events.length, 0);
  await after(2 * S, { game: { ...GAME, playersOnline: 3 } });
  await after(2 * S, { service: systemctlShow("esperando para volver", FELL), game: null });
  assert.deepEqual(events.map((event) => (event.type === "status" ? [event.status.state, event.status.playersOnline] : event.type === "activity" && event.item.kind)), [["running", 3], ["starting", 0], "crashed"]);
  unsubscribe();
  await after(60 * S, { game: GAME, service: systemctlShow("volvió solo", RETURNED) });
  assert.equal(events.length, 3);
});

test("sin registro ni medidas, lo que no puede mirar queda vacío o lo dice, sin inventar", async (t) => {
  const { socketPath } = await watch(t, running);
  for (const action of ["console.history", "players.list", "metrics.recent"]) assert.deepEqual((await ask(socketPath, action)).data, [], action);
  // Sin los archivos del server no se sabe si la lista blanca está prendida.
  assert.deepEqual(await ask(socketPath, "whitelist.get"), { id: 1, ok: true, data: null });
  assert.equal((await ask(socketPath, "server.stop")).error.code, "read_only");
});

test("una mirada que se atrasa no pisa a la que se pidió después", async () => {
  const slow = Promise.withResolvers<void>();
  const waits = [slow.promise, Promise.resolve()];
  const services = [RUNNING, systemctlShow("apagado pedido", { endedAt: T0 })];
  const server = new RealServer({
    service: async () => {
      const service = services.shift()!;
      await waits.shift();
      return parseService(service);
    },
    askGame: async () => GAME,
    now: () => T0,
  });
  const looks = [server.look(), server.look()];
  setImmediate(slow.resolve);
  await Promise.all(looks);
  assert.equal((await server.status()).state, "stopping");
});
