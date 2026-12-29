import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ask, serve, statusOf } from "../test/agent.ts";
import { container, type FakeContainer, startFakeDocker } from "../test/fake-docker.ts";
import { ServerContainer } from "./container.ts";
import type { GameStatus } from "./game-status.ts";
import { RealServer } from "./real-server.ts";

const S = 1000;
const MIN = 60 * S;
/** La hora en que empieza cada test. */
const T0 = Date.UTC(2026, 0, 31, 12);
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 2, maxPlayers: 20, names: [] };

/** Mira un server que corre en un Docker de mentira. Se controla qué contesta Docker, qué contesta el juego y qué hora es. */
async function watch(t: TestContext, first: { container: FakeContainer; game?: GameStatus | null }) {
  const docker = await startFakeDocker(t);
  docker.container = first.container;
  const world = { game: first.game ?? null, now: T0 };
  const own = new ServerContainer({ socketPath: docker.socketPath, name: "server-de-prueba", timeoutMs: 200 });
  const server = new RealServer({ service: () => own.look(), askGame: async () => world.game, now: () => world.now });
  await server.look();
  const { socketPath } = await serve(t, server);
  return {
    docker,
    status: () => statusOf(socketPath),
    /** Pasa el tiempo, cambia algo por fuera y el agente vuelve a mirar. */
    after: async (elapsed: number, changes: { container?: FakeContainer; killedAt?: number; game?: GameStatus | null } = {}) => {
      world.now += elapsed;
      if (changes.game !== undefined) world.game = changes.game;
      if (changes.container !== undefined) docker.container = changes.container;
      if (changes.killedAt !== undefined) docker.killedAt = changes.killedAt;
      await server.look();
      return statusOf(socketPath);
    },
    activity: async () => (await ask(socketPath, "activity.list")).data.map(({ kind, at }: { kind: string; at: number }) => [kind, at - T0]) as [string, number][],
  };
}

const RUNNING = container("prendido", { startedAt: T0 - 60 * MIN });

test("un arranque: apagado, prendiendo hasta que el juego contesta, y prendido", async (t) => {
  const { status, after, activity } = await watch(t, { container: container("nunca se creó") });
  assert.equal((await status()).state, "stopped");
  assert.equal((await after(2 * S, { container: container("creado") })).state, "stopped");
  const starting = await after(8 * S, { container: container("prendido", { startedAt: T0 + 9 * S }) });
  assert.deepEqual([starting.state, starting.since], ["starting", T0 + 9 * S]);
  const on = await after(40 * S, { game: GAME });
  assert.deepEqual([on.state, on.since, on.playersOnline, on.version], ["running", T0 + 50 * S, 2, "Paper 26.4"]);
  assert.deepEqual(await activity(), [["started", 50 * S]]);
});

test("un apagado pedido por fuera: guardando hasta que termina, y no es una caída", async (t) => {
  const { after, activity } = await watch(t, { container: RUNNING, game: GAME });
  const stopping = await after(6 * S, { killedAt: T0 + 5 * S, game: null });
  assert.deepEqual([stopping.state, stopping.since], ["stopping", T0 + 5 * S]);
  const off = await after(20 * S, { container: container("apagado pedido", { startedAt: T0 - 60 * MIN, finishedAt: T0 + 25 * S }) });
  assert.deepEqual([off.state, off.since, off.crashedAt], ["stopped", T0 + 25 * S, null]);
  // El pedido es de la vez anterior: al volver a prenderlo no cuenta.
  const again = await after(10 * S, { container: container("prendido", { startedAt: T0 + 35 * S, finishedAt: T0 + 25 * S }), game: GAME });
  assert.equal(again.state, "running");
  assert.deepEqual(await activity(), [["stopped", 25 * S], ["started", 36 * S]]);
});

test("si se cae y vuelve solo, queda anotado como caída", async (t) => {
  const { after, activity } = await watch(t, { container: RUNNING, game: GAME });
  const waiting = await after(6 * S, { container: container("esperando para volver", { startedAt: T0 - 60 * MIN, finishedAt: T0 + 4 * S }), game: null });
  assert.deepEqual([waiting.state, waiting.since, waiting.crashedAt], ["starting", T0 + 4 * S, T0 + 4 * S]);
  const starting = await after(2 * S, { container: container("volvió solo", { startedAt: T0 + 7 * S, finishedAt: T0 + 4 * S }) });
  assert.deepEqual([starting.state, starting.since, starting.crashedAt], ["starting", T0 + 4 * S, T0 + 4 * S]);
  const back = await after(30 * S, { game: GAME });
  assert.deepEqual([back.state, back.crashedAt], ["running", T0 + 4 * S]);
  assert.deepEqual(await activity(), [["crashed", 4 * S], ["started", 38 * S]]);
});

test("si no logra arrancar queda con problemas, también cuando deja de intentar", async (t) => {
  const { after, activity } = await watch(t, { container: container("creado") });
  const trying = (at: number, restarts: number) => container("esperando para volver", { startedAt: T0 + at - S, finishedAt: T0 + at }, restarts);
  assert.equal((await after(4 * S, { container: trying(3 * S, 1) })).state, "starting");
  const failed = await after(5 * MIN, { container: trying(5 * MIN, 9) });
  assert.deepEqual([failed.state, failed.problem], ["problem", "start_failed"]);
  const gaveUp = await after(4 * S, { container: container("apagado pedido", { startedAt: T0 + 5 * MIN, finishedAt: T0 + 5 * MIN + S, ExitCode: 1 }, 9) });
  assert.deepEqual([gaveUp.state, gaveUp.problem], ["problem", "start_failed"]);
  assert.deepEqual((await activity()).map(([kind]) => kind), ["start_failed"]);
});

test("si lo cortaron a la fuerza lo dice, y si se quedó sin memoria es una caída", async (t) => {
  const forced = await watch(t, { container: RUNNING, game: GAME });
  const cut = { startedAt: T0 - 60 * MIN, finishedAt: T0 + 4 * S, ExitCode: 137 };
  assert.equal((await forced.after(6 * S, { container: container("apagado pedido", cut), game: null })).problem, "stop_forced");
  const killed = await watch(t, { container: RUNNING, game: GAME });
  assert.equal((await killed.after(6 * S, { container: container("esperando para volver", { ...cut, OOMKilled: true }), game: null })).crashedAt, T0 + 4 * S);
});

test("lo que no se entiende de Docker no se adivina", async (t) => {
  const { after, docker } = await watch(t, { container: RUNNING, game: GAME });
  await assert.rejects(after(S, { container: container("prendido", { Status: "bailando" }) }), /Docker.*bailando/);
  await assert.rejects(after(S, { container: container("prendido", { StartedAt: "ayer" }) }), /Docker.*ayer/);
  for (const text of ["", "hola", "[]", "{}"]) {
    docker.answer = (_, response) => response.writeHead(200).end(text);
    await assert.rejects(after(S), /Docker/, text);
  }
  docker.answer = (_, response) => response.writeHead(500).end('{"message":"se rompió algo"}');
  await assert.rejects(after(S), /Docker.*se rompió algo/);
});
