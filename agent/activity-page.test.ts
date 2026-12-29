import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { systemctlShow } from "../test/systemctl.ts";
import { History } from "./history.ts";
import type { ActivityItem, ActivityKind, ActivityPage } from "./minecraft-server.ts";
import { nextId } from "./recent.ts";
import { RealServer } from "./real-server.ts";
import { parseService } from "./systemd.ts";

const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 31, 12);
const GAME = { version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] };

type Past = [ActivityKind, player?: string, by?: string, command?: string];

/** Un agente que ya tiene esa bitácora guardada, una cosa por minuto. El server está prendido. */
async function agentWith(t: TestContext, past: Past[], { saved = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  const history = History.open(join(dir, "history.sqlite"), () => world.now);
  t.after(() => (history.close(), rmSync(dir, { recursive: true, force: true })));
  const world = { now: T0, service: systemctlShow("prendido", { activeAt: T0 - 60 * MIN }) };
  past.forEach(([kind, player, by, command], i) => history.addActivity({ id: i + 1, at: T0 + (i - past.length) * MIN, kind, ...(player && { player }), ...(by && { by }), ...(command && { command }) }));
  const server = new RealServer({ service: async () => parseService(world.service), askGame: async () => GAME, history: saved ? history : null, now: () => world.now });
  await server.look();
  const { socketPath } = await serve(t, server);
  return {
    page: async (params: object = {}) => (await ask(socketPath, "activity.page", params)).data as ActivityPage,
    players: async (params: object = {}) => (await ask(socketPath, "activity.players", params)).data as string[],
    list: async (params: object = {}) => (await ask(socketPath, "activity.list", params)).data as ActivityItem[],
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

test("los números de la bitácora no dicen cuántas cosas pasaron: salen de la hora", async (t) => {
  const { page, stop } = await agentWith(t, [["started"], ["join", "ElZorro"]]);
  await stop();
  const { items } = await page();
  assert.deepEqual(items.map(({ id }) => id), [1, 2, T0 + MIN]);
  // Si el reloj se atrasa tampoco van de corrido, y nunca se repiten.
  const ids = Array.from({ length: 50 }, () => 0);
  ids.forEach((_, i) => (ids[i] = nextId(ids[i - 1] ?? T0, T0 - MIN)));
  assert.ok(ids.every((id, i) => id > (ids[i - 1] ?? T0)));
  assert.ok(ids.some((id, i) => id > (ids[i - 1] ?? T0) + 1));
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
  assert.deepEqual(await seen({ kind: "server" }), [[124], false]);
  assert.deepEqual(await seen({ kind: "server", before: 124 }), [[], false]);
  // Los de Bedrock pueden llevar un punto adelante.
  assert.deepEqual(await seen({ player: ".Pepe" }), [[1], false]);
  const { items, more } = await page({ kind: "players" });
  assert.deepEqual([ids(items).at(-1), items.length, more], [123, 50, true]);
  assert.deepEqual(await page({ player: "NuncaEntro" }), { items: [], more: false, newest: 124 });
  assert.deepEqual(await seen({ player: "ElZorro", kind: "server" }), [[], false]);
  for (const bad of [{ player: "@a" }, { player: 1 }, { kind: "todo" }, { kind: null }]) assert.equal((await ask(bad)).error?.code, "invalid_params");
});

test("lo que se hizo desde el panel se puede ver solo, y prender o apagar figura también con lo del server", async (t) => {
  const by = "TintaRoja";
  const { page, players } = await agentWith(t, [["started"], ["join", "ElZorro"], ["stop", undefined, by], ["leave", "ElZorro"], ["stopped"], ["start", undefined, by], ["started"], ["kick", "Lunita22", "MateAmargo"], ["whitelist_on", undefined, by]]);
  const seen = async (params: object) => ids((await page(params)).items);
  assert.deepEqual(await seen({ kind: "panel" }), [3, 6, 8, 9]);
  assert.deepEqual(await seen({ kind: "server" }), [1, 3, 5, 6, 7]);
  assert.deepEqual(await seen({ kind: "players" }), [2, 4]);
  // Por nombre, tanto lo que hizo como lo que le hicieron.
  assert.deepEqual(await seen({ player: "Lunita22" }), [8]);
  assert.deepEqual(await seen({ player: "mateamargo" }), [8]);
  assert.deepEqual(await seen({ player: by, kind: "server" }), [3, 6]);
  assert.deepEqual(await players(), ["ElZorro", "Lunita22", "MateAmargo", by]);
});

test("un cambio desde el panel entre una caída y su arranque no los separa", async (t) => {
  const people = (count: number) => Array.from({ length: count }, (): [ActivityKind, string] => ["join", "Cactus_7"]);
  const { page } = await agentWith(t, [["crashed"], ["whitelist_on", undefined, "MateAmargo"], ["started"], ...people(49)]);
  assert.deepEqual((await page()).items.slice(0, 3).map(({ kind }) => kind), ["crashed", "whitelist_on", "started"]);
});

test("los comandos vienen solo si se los pide, y si no, nada dice que existen", async (t) => {
  const { page, players, list } = await agentWith(t, [["started"], ["command", undefined, "TintaRoja", "say hola"], ["join", "ElZorro"], ["command", undefined, "MateAmargo", "time set day"]]);
  const without = { items: [1, 3], more: false, newest: 3 };
  for (const params of [{}, { commands: false }]) {
    const seen = await page(params);
    assert.deepEqual({ ...seen, items: ids(seen.items) }, without);
    assert.deepEqual(await players(params), ["ElZorro"]);
    assert.deepEqual(ids(await list(params)), [1, 3]);
  }
  assert.deepEqual((await page({ kind: "commands" })).items, []);
  assert.deepEqual((await page({ kind: "panel" })).items, []);
  assert.deepEqual((await page({ player: "TintaRoja" })).items, []);

  const commands = true;
  assert.deepEqual((await page({ commands })).items.at(-1), { id: 4, at: T0 - MIN, kind: "command", by: "MateAmargo", command: "time set day" });
  assert.deepEqual(ids((await page({ commands, kind: "commands" })).items), [2, 4]);
  assert.deepEqual(ids((await page({ commands, player: "TintaRoja" })).items), [2]);
  assert.deepEqual(await players({ commands }), ["ElZorro", "MateAmargo", "TintaRoja"]);
  assert.deepEqual(ids(await list({ commands })), [1, 2, 3, 4]);
});

test("aunque haya muchos comandos, lo último de la bitácora viene completo", async (t) => {
  const { list } = await agentWith(t, [...upTo(60).map((): Past => ["join", "ElZorro"]), ...upTo(60).map((): Past => ["command", undefined, "MateAmargo", "list"])]);
  assert.deepEqual(ids(await list()), upTo(60).slice(-50));
  assert.deepEqual(ids(await list({ commands: true })), upTo(120).slice(-50));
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
