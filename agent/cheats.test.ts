import assert from "node:assert/strict";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { ask, serve, statusOf } from "../test/agent.ts";
import { systemctlShow } from "../test/systemctl.ts";
import { actions } from "./actions.ts";
import { CheatFiles } from "./cheat-files.ts";
import { History } from "./history.ts";
import type { Cheat, CheatPage, Player, ServerEvent } from "./minecraft-server.ts";
import { RealServer } from "./real-server.ts";
import { parseService } from "./systemd.ts";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 26, 18);
/** Lo que escribe el plugin de verdad: la primera versión, que no anotaba lo de la consola, y la de ahora. */
const example = (month: string) => new URL(`../plugin/example/cheats-${month}.jsonl`, import.meta.url);

/** Una carpeta donde escribe el plugin, y la base del agente. Sobreviven a los reinicios del agente dentro de un test. */
function files(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const plugin = join(dir, "McPanel");
  mkdirSync(plugin);
  let count = 0;
  return {
    plugin,
    database: join(dir, "history.sqlite"),
    path: (month: string) => join(plugin, `cheats-${month}.jsonl`),
    /** Anota como el plugin. `line` es lo que cambia de un pase a creativo de ElZorro, o una línea entera. */
    write: (line: object | string, month = "2026-12") => {
      const id = `10000000-0000-4000-8000-${String(++count).padStart(12, "0")}`;
      const text = typeof line === "string" ? line : JSON.stringify({ id, at: T0 + count, type: "mode", player: "ElZorro", detail: { mode: "creative" }, ...line });
      appendFileSync(join(plugin, `cheats-${month}.jsonl`), `${text}\n`);
    },
  };
}

/** Un agente que copia lo que anota el plugin. */
async function startAgent(t: TestContext, { plugin, database }: { plugin: string; database: string }) {
  const history = History.open(database, () => T0);
  const warnings: string[] = [];
  const warn = (message: string) => warnings.push(message);
  const world = { now: T0, service: systemctlShow("prendido", { startedAt: T0 - HOUR, activeAt: T0 - HOUR }), names: [] as string[] };
  const server = new RealServer({
    service: async () => parseService(world.service),
    askGame: async () => ({ version: "Paper 26.4", playersOnline: world.names.length, maxPlayers: 20, names: world.names }),
    cheatFiles: new CheatFiles(plugin, { warn }),
    history,
    warn,
    now: () => world.now,
  });
  await server.look();
  await server.readCheats();
  const { socketPath } = await serve(t, server);
  t.after(() => history.close());
  return {
    server,
    warnings,
    plugin: async () => (await statusOf(socketPath)).plugin,
    enter: async (name: string) => {
      world.names = [...new Set([...world.names, name])];
      await server.look();
    },
    /** Los que están en creativo. */
    flying: async () => (await ask(socketPath, "players.list")).data.filter(({ creative }: Player) => creative).map(({ name }: Player) => name) as string[],
    /** Pasa el tiempo, cambia algo por fuera y el agente vuelve a mirar. */
    after: async (elapsed: number, service = world.service) => {
      Object.assign(world, { now: world.now + elapsed, service });
      await server.look();
      await server.readCheats();
    },
    page: async (params: object = {}) => (await ask(socketPath, "cheats.page", params)).data as CheatPage,
    all: async () => ((await ask(socketPath, "cheats.page")).data as CheatPage).items,
    players: async () => (await ask(socketPath, "cheats.players")).data as string[],
    recent: async () => (await ask(socketPath, "cheats.list")).data as Cheat[],
    close: () => history.close(),
  };
}

const who = (cheats: Cheat[]) => cheats.map(({ player }) => player);

test("copia lo que anotó la primera versión del plugin", async (t) => {
  const { plugin, database, path } = files(t);
  copyFileSync(example("2026-12"), path("2026-12"));
  const { all, warnings } = await startAgent(t, { plugin, database });
  assert.deepEqual(await all(), [
    { id: 1, at: 1797994257408, player: "Cactus_7", kind: "mode", mode: "creative" },
    { id: 2, at: 1797994277408, player: "Cactus_7", kind: "take", items: { gunpowder: 64, totem_of_undying: 1 } },
    { id: 3, at: 1797994297408, player: "Cactus_7", kind: "blocks", placed: { glass: 12 }, broken: { stone: 30, dirt: 4 } },
    { id: 4, at: 1797994297408, player: "Cactus_7", kind: "mode", mode: "survival", from: "creative", seconds: 40 },
    { id: 5, at: 1798304297408, player: "Lunita22", kind: "mode", mode: "spectator", joined: true },
    { id: 6, at: 1798304309408, player: "Lunita22", kind: "mode", mode: "survival", from: "spectator", seconds: 12 },
    { id: 7, at: 1798304909408, player: "ElZorro", kind: "mode", mode: "creative" },
    { id: 8, at: 1798304969408, player: "MateAmargo", kind: "command", command: "give", args: "@s golden_apple 3" },
    { id: 9, at: 1798305029408, player: "MateAmargo", kind: "op", given: true, to: "Lunita22" },
  ]);
  assert.deepEqual(warnings, []);
});

test("copia lo que se hizo desde la consola, con el comando entero", async (t) => {
  const { plugin, database, path } = files(t);
  copyFileSync(example("2027-01"), path("2027-01"));
  const { all, page, players, warnings } = await startAgent(t, { plugin, database });
  const at = (minute: number) => Date.UTC(2027, 0, 8, 21, 2 + minute, 13, 408);
  assert.deepEqual(await all(), [
    { id: 1, at: at(1), kind: "command", command: "give", args: "Lunita22 diamond 3", console: true, typed: "give Lunita22 diamond 3" },
    { id: 2, at: at(2), kind: "command", command: "effect", args: "give @s speed 60 2", execute: true, console: true, typed: "execute as Lunita22 run effect give @s speed 60 2" },
    { id: 3, at: at(3), player: "ElZorro", kind: "mode", mode: "creative", console: true, typed: "gamemode creative ElZorro" },
    { id: 4, at: at(4), player: "Cactus_7", kind: "op", given: true, console: true, typed: "op Cactus_7" },
    { id: 5, at: at(5), kind: "command", command: "give", args: "Lunita22 diamond 3", console: true, typed: "give Lunita22 diamond 3" },
    { id: 6, at: at(5), player: "ElZorro", kind: "mode", mode: "survival", from: "creative", seconds: 240, console: true, typed: "gamemode survival ElZorro" },
  ]);
  assert.deepEqual((await page({ kind: "commands" })).items.map(({ id }) => id), [1, 2, 4, 5]);
  assert.deepEqual(await players(), ["Cactus_7", "ElZorro"]);
  assert.deepEqual(warnings, []);
});

test("un comando sin jugador vale solo si vino de la consola, y entero", async (t) => {
  const { write, ...where } = files(t);
  const give = { command: "give", args: "@a diamond" };
  write({ type: "command", player: undefined, detail: { ...give, console: true, typed: "give\u202e @a diamond" } });
  const bad = [
    { type: "command", player: undefined, detail: give },
    { type: "command", player: undefined, detail: { ...give, console: true } },
    { type: "command", player: undefined, detail: { ...give, console: "si", typed: "give @a diamond" } },
    { type: "command", player: undefined, detail: { ...give, console: true, typed: "x".repeat(302) } },
    { type: "command", player: undefined, detail: { ...give, console: true, typed: "give @a diamond", order: "corto" } },
    { type: "command", detail: { ...give, console: true, typed: "give @a diamond" } },
    { type: "mode", player: undefined, detail: { mode: "creative", console: true, typed: "gamemode creative @a" } },
    { type: "console", player: undefined, detail: { console: true, typed: "gamemode creative @a" } },
  ];
  for (const line of bad) write(line);
  const { all, warnings } = await startAgent(t, where);
  assert.deepEqual(await all(), [{ id: 1, at: T0 + 1, kind: "command", ...give, console: true, typed: "give @a diamond" }]);
  assert.deepEqual(warnings, [`En cheats-2026-12.jsonl hay ${bad.length} líneas que no se entienden: se saltean.`]);
});

test("si el agente estuvo apagado, al volver se pone al día sin repetir ni perder nada", async (t) => {
  const { write, ...where } = files(t);
  write({ player: "Cactus_7" }, "2026-11");
  write({ player: "ElZorro" });
  const first = await startAgent(t, where);
  write({ player: "Lunita22" });
  await first.server.readCheats();
  await first.server.readCheats();
  assert.deepEqual(who(await first.all()), ["Cactus_7", "ElZorro", "Lunita22"]);
  first.close();

  write({ player: "MateAmargo" });
  write({ player: "PampaDev" }, "2027-01");
  const second = await startAgent(t, where);
  assert.deepEqual(who(await second.all()), ["Cactus_7", "ElZorro", "Lunita22", "MateAmargo", "PampaDev"]);
});

test("borrar el archivo del plugin no borra lo que ya se copió", async (t) => {
  const { write, path, ...where } = files(t);
  write({ player: "ElZorro" });
  const first = await startAgent(t, where);
  rmSync(path("2026-12"));
  await first.server.readCheats();
  // El plugin empieza otro archivo, que es más corto.
  write({ player: "Lunita22" });
  await first.server.readCheats();
  assert.deepEqual(who(await first.all()), ["ElZorro", "Lunita22"]);
  first.close();
  rmSync(where.plugin, { recursive: true });
  assert.deepEqual(who(await (await startAgent(t, where)).all()), ["ElZorro", "Lunita22"]);
});

test("una línea dañada, enorme o de un tipo desconocido se saltea con un aviso, y lo demás sigue", async (t) => {
  const { write, path, ...where } = files(t);
  const bad: (object | string)[] = [
    "esto no es JSON", "[]", "null", '{"id":"', { id: "corto" }, { id: undefined }, { at: "hoy" }, { at: -1 }, { at: 9e15 }, { player: undefined }, { player: "@a" }, { player: "<b>hola</b>" },
    { type: "vuela" }, { type: "constructor" }, { type: 3 }, { detail: null }, { detail: {} }, { detail: { mode: "dios" } }, { detail: { mode: "survival", from: "creative" } },
    { detail: { mode: "survival", from: "creative", seconds: -3 } }, `{"id":"${"x".repeat(700_000)}"}`,
  ];
  write({ player: "ElZorro" });
  for (const line of bad) write(line);
  // Lo que no se conoce de una línea buena no pasa.
  write({ player: "Lunita22", detail: { mode: "creative", extra: "<script>" }, otro: 1 });
  const { server, all, warnings } = await startAgent(t, where);
  assert.deepEqual(who(await all()), ["ElZorro", "Lunita22"]);
  assert.doesNotMatch(JSON.stringify(await all()), /script/);
  assert.deepEqual(warnings, [`En cheats-2026-12.jsonl hay ${bad.length} líneas que no se entienden: se saltean.`]);

  // Una a medio escribir se espera, y no se avisa de nuevo por las de antes.
  const half = JSON.stringify({ id: "20000000-0000-4000-8000-000000000001", at: T0, type: "mode", player: "PampaDev", detail: { mode: "creative" } });
  appendFileSync(path("2026-12"), half.slice(0, 60));
  await server.readCheats();
  assert.equal((await all()).length, 2);
  appendFileSync(path("2026-12"), `${half.slice(60)}\n`);
  await server.readCheats();
  assert.deepEqual(who(await all()), ["ElZorro", "Lunita22", "PampaDev"]);
  assert.equal(warnings.length, 1);
});

test("copia lo que alguien sacó del creativo", async (t) => {
  const { write, ...where } = files(t);
  const items = { diamond_block: 10, elytra: 1 };
  write({ type: "take", detail: { items, extra: 1 } });
  write({ player: "Lunita22" });
  for (const bad of [undefined, {}, [], "nada", { diamond: 0 }, { diamond: -1 }, { diamond: 1.5 }, { diamond: "1" }, { "<b>": 1 }]) write({ type: "take", detail: { items: bad } });
  const { all, page, warnings } = await startAgent(t, where);
  assert.deepEqual(await all(), [
    { id: 1, at: T0 + 1, player: "ElZorro", kind: "take", items },
    { id: 2, at: T0 + 2, player: "Lunita22", kind: "mode", mode: "creative" },
  ]);
  assert.deepEqual((await page({ kind: "take" })).items.map(({ id }) => id), [1]);
  assert.deepEqual(warnings, ["En cheats-2026-12.jsonl hay 9 líneas que no se entienden: se saltean."]);
});

test("copia los bloques que alguien puso y rompió en creativo", async (t) => {
  const { write, ...where } = files(t);
  const [placed, broken] = [{ glass: 12 }, { stone: 30, dirt: 4 }];
  write({ type: "blocks", detail: { placed, broken } });
  write({ type: "blocks", detail: { placed: {}, broken } });
  for (const detail of [{ placed: {}, broken: {} }, { placed }, { broken }, { placed, broken: { dirt: -4 } }]) write({ type: "blocks", detail });
  const { all, warnings } = await startAgent(t, where);
  assert.deepEqual(await all(), [
    { id: 1, at: T0 + 1, player: "ElZorro", kind: "blocks", placed, broken },
    { id: 2, at: T0 + 2, player: "ElZorro", kind: "blocks", placed: {}, broken },
  ]);
  assert.equal(warnings.length, 1);
});

test("copia quién recibió o perdió op, y se busca por cualquiera de los dos", async (t) => {
  const { write, ...where } = files(t);
  write({ type: "op", player: "MateAmargo", detail: { given: true, to: "Lunita22", extra: 1 } });
  write({ type: "op", player: "Lunita22", detail: { given: false, console: true } });
  write({ type: "op", player: "Cactus_7", detail: { given: true } });
  write({ player: "ElZorro" });
  for (const detail of [{}, { given: "si" }, { given: true, to: "<b>" }, { given: true, console: "si" }, { given: true, to: "Lunita22", console: true }]) write({ type: "op", detail });
  const { all, page, players, warnings } = await startAgent(t, where);
  const [byPlayer, byConsole, unknown] = await all();
  assert.deepEqual([byPlayer, byConsole, unknown], [
    { id: 1, at: T0 + 1, player: "MateAmargo", kind: "op", given: true, to: "Lunita22" },
    { id: 2, at: T0 + 2, player: "Lunita22", kind: "op", given: false, console: true },
    { id: 3, at: T0 + 3, player: "Cactus_7", kind: "op", given: true },
  ]);
  assert.deepEqual((await page({ kind: "commands" })).items.map(({ id }) => id), [1, 2, 3]);
  assert.deepEqual((await page({ player: "lunita22" })).items.map(({ id }) => id), [1, 2]);
  assert.deepEqual(await players(), ["Cactus_7", "ElZorro", "Lunita22", "MateAmargo"]);
  assert.deepEqual(warnings, ["En cheats-2026-12.jsonl hay 5 líneas que no se entienden: se saltean."]);
});

test("copia los comandos de trampa, y ningún otro", async (t) => {
  const { write, ...where } = files(t);
  write({ type: "command", detail: { command: "give", args: "@s diamond 3", extra: 1 } });
  write({ type: "command", detail: { command: "fly", args: "", execute: true } });
  // Lo que no se ve podría dar vuelta el renglón o esconder algo.
  write({ type: "command", detail: { command: "effect", args: "give\u202e @s\n\u0000 speed\ud800" } });
  const bad = [
    { command: "login", args: "secreto" }, { command: "tp", args: "Lunita22" }, { command: "constructor", args: "" }, { command: "give" }, { command: "give", args: 3 },
    { command: "give", args: "x".repeat(201) }, { command: "give", args: "", execute: "si" },
  ];
  for (const detail of bad) write({ type: "command", detail });
  write({ player: "Lunita22" });
  const { all, page, warnings } = await startAgent(t, where);
  assert.deepEqual((await all()).slice(0, 3), [
    { id: 1, at: T0 + 1, player: "ElZorro", kind: "command", command: "give", args: "@s diamond 3" },
    { id: 2, at: T0 + 2, player: "ElZorro", kind: "command", command: "fly", args: "", execute: true },
    { id: 3, at: T0 + 3, player: "ElZorro", kind: "command", command: "effect", args: "give @s speed" },
  ]);
  assert.deepEqual((await page({ kind: "commands" })).items.map(({ id }) => id), [1, 2, 3]);
  assert.deepEqual(warnings, [`En cheats-2026-12.jsonl hay ${bad.length} líneas que no se entienden: se saltean.`]);
});

test("las trampas no se borran nunca, aunque la bitácora guarde 30 días", async (t) => {
  const { write, ...where } = files(t);
  write({ at: T0 - 400 * 24 * HOUR });
  const { all } = await startAgent(t, where);
  const history = History.open(where.database, () => T0);
  history.addMinute({ at: T0, tps: 20, memoryMb: 1, cpuPercent: 1, players: 0 });
  history.close();
  assert.equal((await all()).length, 1);
  // En la lista cerrada no hay nada que las cambie.
  for (const [name, { changes }] of Object.entries(actions)) if (name.startsWith("cheats.")) assert.equal(changes, false, name);
});

test("si no se pueden guardar no se pierden: se vuelve a probar", async (t) => {
  const { write, ...where } = files(t);
  const { server, all } = await startAgent(t, where);
  // Otro programa tiene la base tomada.
  const other = new DatabaseSync(where.database);
  other.exec("BEGIN IMMEDIATE");
  write({ player: "ElZorro" });
  await assert.rejects(server.readCheats());
  other.exec("COMMIT");
  other.close();
  await server.readCheats();
  assert.deepEqual(who(await all()), ["ElZorro"]);
});

test("el historial de tramposos se lee hacia atrás de a páginas y se filtra por jugador y por tipo", async (t) => {
  const { write, ...where } = files(t);
  write({ player: "Cactus_7" });
  for (let i = 0; i < 120; i++) write({ player: i % 2 ? "Lunita22" : "MateAmargo" });
  const { page, players } = await startAgent(t, where);
  const read: Cheat[] = [];
  for (let more = true; more; ) {
    const next = await page(read[0] && { before: read[0].id });
    read.unshift(...next.items);
    more = next.more;
  }
  assert.deepEqual(read.map(({ id }) => id), Array.from({ length: 121 }, (_, i) => i + 1));
  assert.deepEqual((await page({ player: "cactus_7", kind: "mode" })).items.map(({ id }) => id), [1]);
  assert.deepEqual(await page({ player: "NuncaEntro" }), { items: [], more: false, newest: 121 });
  assert.deepEqual(await players(), ["Cactus_7", "Lunita22", "MateAmargo"]);
});

test("las trampas nuevas llegan en vivo, y las últimas se pueden pedir juntas", async (t) => {
  const { write, ...where } = files(t);
  for (let i = 0; i < 60; i++) write({ player: "Cactus_7" });
  const { server, recent } = await startAgent(t, where);
  assert.deepEqual((await recent()).map(({ id }) => id), Array.from({ length: 50 }, (_, i) => i + 11));
  const events: ServerEvent[] = [];
  server.subscribe((event) => events.push(event));
  write({ player: "ElZorro" });
  await server.readCheats();
  await server.readCheats();
  const cheats = events.filter((event) => event.type === "cheat").map(({ item }) => item);
  assert.deepEqual(cheats, [{ id: 61, at: T0 + 61, player: "ElZorro", kind: "mode", mode: "creative" }]);
  assert.deepEqual((await recent()).at(-1), cheats[0]);
});

/** Prendido desde ese momento. */
const on = (activeAt: number) => systemctlShow("prendido", { startedAt: activeAt, activeAt });
const started = (at: number) => ({ type: "started", player: undefined, detail: {}, at });

test("dice si el plugin anota, si no está o si el server arrancó sin él", async (t) => {
  const { write, path, ...where } = files(t);
  const { server, plugin, after } = await startAgent(t, where);
  const events: ServerEvent[] = [];
  server.subscribe((event) => events.push(event));
  assert.equal(await plugin(), "missing");
  write(started(T0 + 5000));
  await after(10_000, on(T0));
  assert.equal(await plugin(), "recording");
  assert.equal(events.filter((event) => event.type === "status").at(-1)!.status.plugin, "recording", "avisa solo");
  // Borrar el archivo no cambia que arrancó.
  rmSync(path("2026-12"));
  await after(1000);
  assert.equal(await plugin(), "recording");

  await after(1000, systemctlShow("apagado"));
  assert.equal(await plugin(), "recording");
  // Recién prendido puede faltar un instante hasta que lo anote.
  await after(1000, on(T0 + 12_000));
  assert.equal(await plugin(), "recording");
  await after(30_000);
  assert.equal(await plugin(), "not_loaded");
  assert.equal(events.filter((event) => event.type === "status").at(-1)!.status.plugin, "not_loaded");

  // Apagarlo no arregla nada, ni volver a prenderlo sin el plugin.
  await after(1000, systemctlShow("apagado"));
  assert.equal(await plugin(), "not_loaded");
  await after(1000, on(T0 + 45_000));
  assert.equal(await plugin(), "not_loaded");
  write(started(T0 + 46_000));
  await after(1000);
  assert.equal(await plugin(), "recording");

  // Al reiniciarse el agente se acuerda.
  const again = await startAgent(t, where);
  await again.after(61_000, on(T0 + 60_000));
  await again.after(30_000);
  assert.equal(await again.plugin(), "not_loaded");
  await again.after(1000, on(T0));
  assert.equal(await again.plugin(), "recording");
});

test("si no puede leer lo que anota el plugin, lo dice", async (t) => {
  const { write, ...where } = files(t);
  write(started(T0 - HOUR + 1000));
  const { server, plugin, after } = await startAgent(t, where);
  assert.equal(await plugin(), "recording");
  rmSync(where.plugin, { recursive: true });
  writeFileSync(where.plugin, "no es una carpeta");
  await assert.rejects(server.readCheats());
  assert.equal(await plugin(), "failing");
  rmSync(where.plugin);
  await after(1000);
  assert.equal(await plugin(), "recording");
});

test("dice quién está jugando en creativo ahora, si el plugin está anotando", async (t) => {
  const { write, ...where } = files(t);
  write(started(T0 - HOUR + 1000));
  write({ player: "Cactus_7" });
  const { server, after, flying, enter } = await startAgent(t, where);
  await enter("ElZorro");
  await enter("Lunita22");
  assert.deepEqual(await flying(), [], "Cactus_7 no está conectado");
  const events: ServerEvent[] = [];
  server.subscribe((event) => events.push(event));
  write({ player: "ElZorro" });
  write({ player: "Lunita22", detail: { mode: "spectator" } });
  await after(1000);
  assert.deepEqual(await flying(), ["ElZorro"]);
  assert.equal(events.filter((event) => event.type === "players").at(-1)!.players.find(({ name }) => name === "ElZorro")!.creative, true);
  write({ player: "ElZorro", detail: { mode: "survival", from: "creative", seconds: 9 } });
  await after(1000);
  assert.deepEqual(await flying(), []);

  // Sigue en creativo al volver a mirar, pero si el server arranca sin el plugin ya no se sabe.
  await enter("Cactus_7");
  assert.deepEqual(await flying(), ["Cactus_7"]);
  await after(60_000, on(T0 + 30_000));
  await enter("Cactus_7");
  await after(60_000);
  assert.deepEqual(await flying(), []);
});
