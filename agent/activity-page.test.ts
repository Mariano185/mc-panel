import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { systemctlShow } from "../test/systemctl.ts";
import { History } from "./history.ts";
import type { ActivityItem, ActivityKind, ActivityPage } from "./minecraft-server.ts";
import { RealServer } from "./real-server.ts";

const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 31, 12);
const GAME = { version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] };

/** Un agente que ya tiene esa bitácora guardada, una cosa por minuto. El server está prendido. */
async function agentWith(t: TestContext, past: [ActivityKind, string?][], { saved = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  const history = History.open(join(dir, "history.sqlite"), () => world.now);
  t.after(() => (history.close(), rmSync(dir, { recursive: true, force: true })));
  const world = { now: T0, service: systemctlShow("prendido", { activeAt: T0 - 60 * MIN }) };
  past.forEach(([kind, player], i) => history.addActivity({ id: i + 1, at: T0 + (i - past.length) * MIN, kind, ...(player && { player }) }));
  const server = new RealServer({ showService: async () => world.service, askGame: async () => GAME, history: saved ? history : null, now: () => world.now });
  await server.look();
  const { socketPath } = await serve(t, server);
  return {
    page: async (params: object = {}) => (await ask(socketPath, "activity.page", params)).data as ActivityPage,
    players: async () => (await ask(socketPath, "activity.players")).data as string[],
    ask: (params: object) => ask(socketPath, "activity.page", params),
    /** El server se apaga: una cosa más en la bitácora. */
    stop: async () => {
      world.now += MIN;
      world.service = systemctlShow("apagado");
      await server.look();
    },
  };
}

const ids = (items: ActivityItem[]) => items.map(({ id }) => id);
const upTo = (last: number) => Array.from({ length: last }, (_, i) => i + 1);

test("la bitácora se lee hacia atrás de a páginas, sin repetir ni saltear aunque pasen cosas", async (t) => {
  const { page, stop } = await agentWith(t, upTo(130).map((i) => [i % 2 ? "join" : "leave", "ElZorro"]));
  const first = await page();
  assert.deepEqual(first.items.at(-1), { id: 130, at: T0 - MIN, kind: "leave", player: "ElZorro" }, "termina en lo último que pasó");
  const read = [...first.items];
  for (let more = first.more; more; ) {
    await stop();
    const next = await page({ before: read[0]!.id });
    assert.ok(next.items.length > 0 && next.items.length < 130);
    read.unshift(...next.items);
    more = next.more;
  }
  assert.deepEqual(ids(read), upTo(130));
  assert.equal((await page()).items.at(-1)!.kind, "stopped");
});

test("de la bitácora se pide desde un lugar que exista", async (t) => {
  const { ask, page } = await agentWith(t, [["started"]]);
  assert.deepEqual(await page({ before: 1 }), { items: [], more: false, newest: 1 });
  for (const before of ["1", 1.5, -1, null, {}]) assert.equal((await ask({ before })).error?.code, "invalid_params", String(before));
});

test("si la base no anda, queda lo último que vio el agente", async (t) => {
  const { page, stop } = await agentWith(t, [["started"]], { saved: false });
  await stop();
  const { items, more } = await page();
  assert.deepEqual([items.map(({ kind }) => kind), more], [["stopped"], false]);
});

test("la bitácora se puede filtrar por jugador, y por la gente o el server", async (t) => {
  const noise = Array.from({ length: 120 }, (): [ActivityKind, string] => ["join", "Cactus_7"]);
  const { page, ask } = await agentWith(t, [["join", ".Pepe"], ["join", "ElZorro"], ...noise, ["leave", "ElZorro"], ["crashed"]]);
  const seen = async (params: object) => {
    const { items, more } = await page(params);
    return [ids(items), more];
  };
  // Las mayúsculas de un nombre no cuentan, y no hay que pasar por las páginas del medio.
  assert.deepEqual(await seen({ player: "elzorro" }), [[2, 123], false]);
  assert.deepEqual(await seen({ about: "server" }), [[124], false]);
  assert.deepEqual(await seen({ about: "server", before: 124 }), [[], false]);
  // Los de Bedrock pueden llevar un punto adelante.
  assert.deepEqual(await seen({ player: ".Pepe" }), [[1], false]);
  const { items, more } = await page({ about: "players" });
  assert.deepEqual([ids(items).at(-1), items.length, more], [123, 50, true]);
  assert.deepEqual(await page({ player: "NuncaEntro" }), { items: [], more: false, newest: 124 });
  assert.deepEqual(await seen({ player: "ElZorro", about: "server" }), [[], false]);
  for (const bad of [{ player: "@a" }, { player: 1 }, { about: "todo" }, { about: null }]) assert.equal((await ask(bad)).error?.code, "invalid_params");
});

test("dice quiénes aparecen en la bitácora, en orden y sin repetir", async (t) => {
  const { players } = await agentWith(t, [["started"], ["join", "elzorro"], ["join", "Lunita22"], ["join", "Cactus_7"], ["join", "ElZorro"], ["leave", "Lunita22"]]);
  assert.deepEqual(await players(), ["Cactus_7", "ElZorro", "Lunita22"]);
});

test("una caída y el arranque que le sigue vienen en la misma página", async (t) => {
  const people = (count: number) => Array.from({ length: count }, (): [ActivityKind, string] => ["join", "Cactus_7"]);
  // El arranque es lo más viejo que entra en la página, y la salida de alguien se anotó después de la caída.
  const { page } = await agentWith(t, [...people(9), ["crashed"], ["leave", "Cactus_7"], ["started"], ...people(49)]);
  const first = await page();
  assert.deepEqual(first.items.slice(0, 3).map(({ kind }) => kind), ["crashed", "leave", "started"]);
  assert.deepEqual(ids((await page({ before: first.items[0]!.id })).items), upTo(9));

  const other = await agentWith(t, [...people(9), ["stopped"], ["started"], ...people(49)]);
  assert.equal((await other.page()).items[0]!.kind, "started", "un apagado no se junta con nada");
});
