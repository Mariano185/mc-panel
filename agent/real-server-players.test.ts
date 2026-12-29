import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, mkdirSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { copySampleServer, sampleId, type SamplePlayer } from "../test/sample-server.ts";
import { systemctlShow } from "../test/systemctl.ts";
import type { GameStatus } from "./game-status.ts";
import type { Player, ServerEvent } from "./minecraft-server.ts";
import { PlayerFiles } from "./player-files.ts";
import { RealServer } from "./real-server.ts";
import { parseService } from "./systemd.ts";
import { readText } from "./watched-file.ts";

const S = 1000;
const MIN = 60 * S;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 0, 31, 21);
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] };
const RUNNING = systemctlShow("prendido", { startedAt: T0 - 60 * MIN, activeAt: T0 - 60 * MIN });
/** Cuándo se guardaron las estadísticas de cada jugador de la carpeta de ejemplo. */
const LAST_PLAYED: Partial<Record<SamplePlayer, number>> = {
  MateAmargo: T0 - HOUR, Lunita22: T0 - 2 * HOUR, Cactus_7: T0 - DAY, RompeTodo99: T0 - 3 * DAY, ElZorroDeAntes: T0 - 90 * DAY, ElZorro: T0 - 5 * DAY, PampaDev: T0 - 8 * DAY,
};

/** Un server de verdad mirando una copia de la carpeta inventada, que la prueba puede cambiar. */
async function watchPlayers(t: TestContext, files: Record<string, string> = {}) {
  const folder = copySampleServer(LAST_PLAYED);
  t.after(() => rmSync(folder.dir, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) folder.write(file, content);
  const world = { now: T0, game: GAME, service: RUNNING, beforeRead: (_path: string) => {}, onRead: (_path: string) => {} };
  const logged: string[] = [];
  const reads: string[] = [];
  const warnings: string[] = [];
  const server = new RealServer({
    service: async () => parseService(world.service),
    askGame: async () => world.game,
    log: { read: async () => ({ lines: logged.splice(0), writtenAt: world.now }) },
    playerFiles: new PlayerFiles(folder.dir, {
      warn: (message) => void warnings.push(message),
      readText: async (path) => {
        reads.push(relative(folder.dir, path));
        world.beforeRead(path);
        const text = await readText(path);
        world.onRead(path);
        return text;
      },
    }),
    now: () => world.now,
  });
  await server.look();
  await server.readPlayers();
  const { socketPath } = await serve(t, server);
  return {
    ...folder,
    server,
    socketPath,
    warnings,
    /** Los archivos que se leyeron desde la última vez que se preguntó. */
    reads: () => reads.splice(0).sort(),
    /** Algo que pasa justo antes de que lea un archivo que ya vio que cambió. */
    beforeRead: (happens: (path: string) => void) => void (world.beforeRead = happens),
    /** Algo que pasa justo después de que el agente leyó un archivo. */
    onRead: (happens: (path: string) => void) => void (world.onRead = happens),
    pass: (elapsed: number) => void (world.now += elapsed),
    /** El server escribe en su registro, a la hora de la prueba, y dice cuántos juegan. */
    log: async (playersOnline: number, ...messages: string[]) => {
      world.game = { ...GAME, playersOnline };
      await server.look();
      const time = new Date(world.now).toTimeString().slice(0, 8);
      logged.push(...messages.map((message) => (message.startsWith("[") ? `[${time}] ${message}` : `[${time}] [Server thread/INFO]: ${message}`)));
      await server.readLog();
    },
    /** Lo que contesta el agente después de volver a mirar los archivos, como hace cada 2 segundos. */
    players: async () => {
      await server.readPlayers();
      return (await ask(socketPath, "players.list")).data as Player[];
    },
  };
}

const enters = (name: string, address: string) => [`${name}[${address}] logged in with entity id 214 at ([world]12.5, 71.0, -340.2)`, `${name} joined the game`];
const byName = (players: Player[]) => Object.fromEntries(players.map(({ name, ...player }) => [name, player]));
const numbers = ({ playedMinutes, deaths, walkedMeters, mobKills }: Omit<Player, "name">) => [playedMinutes, deaths, walkedMeters, mobKills];

test("están los que jugaron alguna vez, con sus números", async (t) => {
  const { players } = await watchPlayers(t);
  const all = byName(await players());
  // 4.471.200 ticks, a 20 por segundo, son 223.560 segundos: 3.726 minutos. Caminó 10.234.567 cm, corrió 7.000.000,
  // agachado 500.033, nadó 265.400 y en bote 400.000: 18.400.000 cm. Volar, caer o ir a caballo no suman.
  assert.deepEqual(numbers(all.MateAmargo!), [3726, 41, 184_000, 1312]);
  assert.deepEqual(numbers(all.ElZorro!), [1080, 33, 52_000, 409]);
});

test("una estadística que falta vale cero, y uno sin estadísticas figura igual si el server guardó algo suyo", async (t) => {
  const { players, saveData } = await watchPlayers(t);
  const all = byName(await players());
  // Nunca murió, y caminó 150 cm y anduvo 49 en bote. Le falta un tick para los 2.460 minutos: todavía son 2.459.
  assert.deepEqual(numbers(all.Lunita22!), [2459, 0, 2, 846]);
  assert.deepEqual(numbers(all.Cactus_7!), [0, 0, 0, 0]);

  // Su nombre está en el server porque alguien lo nombró en un comando, pero nunca entró.
  assert.equal(all.NuncaEntro, undefined);
  saveData("NuncaEntro", T0 - 4 * DAY);
  const { NuncaEntro } = byName(await players());
  assert.deepEqual([NuncaEntro!.status, NuncaEntro!.since, ...numbers(NuncaEntro!)], ["offline", T0 - 4 * DAY, 0, 0, 0, 0]);
});

test("desconectado desde que el server guardó sus datos por última vez", async (t) => {
  const { players } = await watchPlayers(t);
  const all = byName(await players());
  assert.deepEqual([all.MateAmargo!.status, all.MateAmargo!.since], ["offline", T0 - HOUR]);
  assert.deepEqual([all.Cactus_7!.status, all.Cactus_7!.since], ["offline", T0 - DAY]);
});

test("un nombre repetido aparece una sola vez, con los números del que jugó último", async (t) => {
  const { players, write, statsPath, saveStats } = await watchPlayers(t);
  const zorros = async () => (await players()).filter(({ name }) => name.toLowerCase() === "elzorro").map((player) => [player.name, player.since, ...numbers(player)]);
  assert.deepEqual(await zorros(), [["ElZorro", T0 - 5 * DAY, 1080, 33, 52_000, 409]]);

  write("banned-players.json", []);
  write("whitelist.json", []);
  // Las mayúsculas no cuentan. Y si un mismo jugador cambió de nombre, vale el más nuevo, esté donde esté en el archivo.
  write("usercache.json", [
    { name: "ELZORRO", uuid: sampleId("ElZorroDeAntes"), expiresOn: "2026-02-28 10:00:00 +0000" },
    { name: "ElZorro", uuid: sampleId("ElZorro"), expiresOn: "2026-02-24 18:05:00 +0000" },
    { name: "Lunita22", uuid: sampleId("Lunita22"), expiresOn: "2026-02-24 18:05:00 +0000" },
    { name: "LunaDeAntes", uuid: sampleId("Lunita22"), expiresOn: "2026-02-24 18:05:00 +0300" },
  ]);
  saveStats("ElZorroDeAntes", { "minecraft:play_time": 1200 }, T0);
  assert.deepEqual(await zorros(), [["ELZORRO", T0, 1, 0, 0, 0]]);
  assert.deepEqual((await players()).map(({ name }) => name).sort(), ["ELZORRO", "Lunita22"]);
  assert.ok(existsSync(statsPath("sinNombre")));
});

test("de los conectados manda el registro, con los números del archivo; el que recién llega por primera vez tiene ceros", async (t) => {
  const { players, log, pass, saveStats, server } = await watchPlayers(t);
  await log(2, ...enters("MateAmargo", "/203.0.113.7:50312"), ...enters("Recien_Llegado", "/203.0.113.8:50312"));
  const since = T0;
  const seen = async (name: string) => {
    const player = byName(await players())[name]!;
    return [player.status, player.since, ...numbers(player)];
  };
  assert.deepEqual(await seen("MateAmargo"), ["online", since, 3726, 41, 184_000, 1312]);
  assert.deepEqual(await seen("Recien_Llegado"), ["online", since, 0, 0, 0, 0]);

  // El server guarda los números cada tanto: el panel los ve recién ahí, y avisa.
  const events: ServerEvent[] = [];
  server.subscribe((event) => events.push(event));
  pass(5 * MIN);
  await players();
  assert.deepEqual(events, []);
  saveStats("MateAmargo", { "minecraft:play_time": 4_477_200, "minecraft:deaths": 42 }, T0 + 5 * MIN);
  assert.deepEqual(await seen("MateAmargo"), ["online", since, 3731, 42, 0, 0]);
  assert.deepEqual(events.map(({ type }) => type), ["players"]);

  // Alguien que entra y sale con el mismo nombre en otras mayúsculas no lo desconecta.
  await log(2, ...enters("MATEAMARGO", "/203.0.113.9:50312"), "MATEAMARGO left the game");
  assert.deepEqual((await seen("MateAmargo")).slice(0, 2), ["online", since]);
  await log(1, "MateAmargo left the game");
  assert.deepEqual((await seen("MateAmargo")).slice(0, 2), ["offline", T0 + 5 * MIN]);
});

test("si banean a alguien que está jugando, figura conectado hasta que sale", async (t) => {
  const { players, log, write } = await watchPlayers(t);
  await log(1, ...enters("Lunita22", "/203.0.113.8:50312"));
  write("banned-players.json", [{ uuid: sampleId("Lunita22"), name: "Lunita22", created: "2026-01-31 20:59:00 +0000", source: "Server", expires: "forever", reason: "" }]);
  assert.equal(byName(await players()).Lunita22!.status, "online");
  await log(0, "Lunita22 left the game");
  const { status, since } = byName(await players()).Lunita22!;
  assert.deepEqual([status, since], ["banned", T0 - MIN]);
});

const statsFile = (player: SamplePlayer) => join("world", "players", "stats", `${sampleId(player)}.json`);

test("cada archivo se vuelve a leer solo cuando cambia, aunque esté dañado", async (t) => {
  const { players, reads, saveStats } = await watchPlayers(t);
  const first = reads();
  for (const file of ["usercache.json", statsFile("MateAmargo"), statsFile("PampaDev")]) assert.ok(first.includes(file), file);
  assert.equal(new Set(first).size, first.length);
  // De quien no se sabe el nombre no hace falta leer nada.
  assert.ok(!first.includes(statsFile("sinNombre")));

  for (let i = 0; i < 5; i++) await players();
  assert.deepEqual(reads(), []);

  saveStats("MateAmargo", { "minecraft:play_time": 1_200_000 });
  assert.deepEqual(numbers(byName(await players()).MateAmargo!), [1000, 0, 0, 0]);
  await players();
  assert.deepEqual(reads(), [statsFile("MateAmargo")]);
});

test("un archivo que el server está escribiendo justo cuando se lee se saltea, y se lee bien a la vez siguiente", async (t) => {
  const { players, reads, onRead, write, saveStats, warnings } = await watchPlayers(t);
  const before = await players();
  reads();
  // El server vació el archivo y va por la mitad cuando el agente lo lee; termina antes de que se dé cuenta.
  write(statsFile("MateAmargo"), '{"stats":{"minecraft:custom":{"minecraft:play_time":60', T0 - HOUR);
  onRead((path) => path.endsWith(statsFile("MateAmargo")) && saveStats("MateAmargo", { "minecraft:play_time": 6000 }, T0 - HOUR));
  assert.deepEqual(await players(), before);
  onRead(() => {});
  assert.deepEqual(numbers(byName(await players()).MateAmargo!), [5, 0, 0, 0]);
  assert.deepEqual(warnings.filter((warning) => warning.includes(statsFile("MateAmargo"))), []);
});

test("un archivo dañado, enorme o raro no afecta al resto: queda lo último que se pudo leer, y se avisa una sola vez", async (t) => {
  const { players, write, dir, warnings, reads } = await watchPlayers(t);
  const before = await players();
  // El de PampaDev viene cortado en los ejemplos: nunca se pudo leer.
  assert.deepEqual(numbers(byName(before).PampaDev!), [0, 0, 0, 0]);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0]!, /nombre de 1 jugador/);
  assert.match(warnings[1]!, /0007\.json.*dañado/);

  write("usercache.json", '[{"name":"MateAmargo","uuid":');
  write(statsFile("MateAmargo"), '{"stats":{"minecraft:custom":{"minecraft:play_ti', T0 - HOUR);
  write(statsFile("Lunita22"), '["secreto-77"]', T0 - 2 * HOUR);
  truncateSync(join(dir, statsFile("Cactus_7")), 5 * 1024 * 1024);
  utimesSync(join(dir, statsFile("Cactus_7")), (T0 - DAY) / S, (T0 - DAY) / S);
  rmSync(join(dir, statsFile("RompeTodo99")));
  mkdirSync(join(dir, statsFile("RompeTodo99")));
  utimesSync(join(dir, statsFile("RompeTodo99")), (T0 - 3 * DAY) / S, (T0 - 3 * DAY) / S);
  reads();
  for (let i = 0; i < 4; i++) assert.deepEqual(await players(), before);
  // Ni el enorme ni el que no es un archivo se llegan a leer.
  assert.deepEqual(reads(), ["usercache.json", statsFile("MateAmargo"), statsFile("Lunita22")].sort());
  assert.equal(warnings.length, 7);
  for (const file of ["usercache.json", ...(["MateAmargo", "Lunita22", "Cactus_7", "RompeTodo99"] as const).map(statsFile)]) {
    assert.equal(warnings.filter((warning) => warning.includes(file)).length, 1, file);
  }
  assert.doesNotMatch(warnings.join(), /secreto-77/);
});

test("un archivo que crece mientras se lee no pasa del tope", async (t) => {
  const { players, onRead, beforeRead, saveStats, statsPath, warnings } = await watchPlayers(t);
  saveStats("MateAmargo", { "minecraft:deaths": 42 }, T0 - HOUR);
  // Entero sigue siendo JSON válido: lo único malo es lo que ocupa.
  beforeRead((path) => path === statsPath("MateAmargo") && appendFileSync(path, " ".repeat(5 * 1024 * 1024)));
  assert.equal(byName(await players()).MateAmargo!.deaths, 41);
  beforeRead(() => {});
  onRead(() => assert.fail("no hace falta leerlo de nuevo"));
  for (let i = 0; i < 3; i++) assert.equal(byName(await players()).MateAmargo!.deaths, 41);
  assert.equal(warnings.filter((warning) => /0001\.json.*demasiado grande/.test(warning)).length, 1);
});

test("un archivo que no se deja leer no afecta al resto, y se prueba de nuevo aunque no cambie", async (t) => {
  const { players, onRead, saveStats, dir, warnings } = await watchPlayers(t);
  saveStats("MateAmargo", { "minecraft:deaths": 42 }, T0 - HOUR);
  onRead((path) => {
    if (path.endsWith(statsFile("MateAmargo"))) throw Object.assign(new Error("EIO: i/o error"), { code: "EIO" });
  });
  // Un enlace que da vueltas ni siquiera se puede mirar.
  rmSync(join(dir, statsFile("Lunita22")));
  symlinkSync(`${sampleId("Lunita22")}.json`, join(dir, statsFile("Lunita22")));
  for (let i = 0; i < 3; i++) {
    const all = byName(await players());
    assert.deepEqual([all.MateAmargo!.deaths, all.Lunita22!.mobKills, all.ElZorro!.deaths], [41, 846, 33]);
  }
  assert.deepEqual(warnings.filter((warning) => /EIO|ELOOP/.test(warning)).length, 2);
  onRead(() => {});
  assert.equal(byName(await players()).MateAmargo!.deaths, 42);
});

test("si una carpeta de los jugadores no se deja mirar, avisa una vez y lo demás se sigue actualizando", async (t) => {
  const { players, write, dir, socketPath, warnings, reads, saveData, saveStats } = await watchPlayers(t);
  const folder = (name: string) => join(dir, "world", "players", name);
  saveData("NuncaEntro", T0 - 4 * DAY);
  const before = byName(await players());
  const told = (name: string) => warnings.filter((warning) => warning.includes(folder(name)) && warning.includes("ENOTDIR"));

  // En lugar de la carpeta hay un archivo.
  renameSync(folder("stats"), folder("antes"));
  write(join("world", "players", "stats"), "no es una carpeta");
  write("banned-players.json", []);
  write("whitelist.json", [{ uuid: sampleId("ElZorro"), name: "ElZorro" }]);
  warnings.length = 0;
  reads();
  for (let i = 0; i < 4; i++) {
    const { RompeTodo99, ...others } = byName(await players());
    assert.deepEqual([RompeTodo99!.status, ...numbers(RompeTodo99!)], ["offline", 60, 2, 3000, 12]);
    assert.deepEqual(others, (({ RompeTodo99: _, ...rest }) => rest)(before));
  }
  assert.deepEqual((await ask(socketPath, "whitelist.get")).data.names, ["ElZorro"]);
  assert.deepEqual(reads(), ["banned-players.json", "whitelist.json"]);
  assert.equal(told("stats").length, 1);
  assert.equal(warnings.length, 1);

  // Cuando se arregla, sigue como siempre. Con la otra carpeta pasa lo mismo.
  rmSync(folder("stats"));
  renameSync(folder("antes"), folder("stats"));
  rmSync(folder("data"), { recursive: true });
  write(join("world", "players", "data"), "no es una carpeta");
  saveStats("MateAmargo", { "minecraft:deaths": 42 });
  for (let i = 0; i < 3; i++) {
    const { MateAmargo, NuncaEntro } = byName(await players());
    assert.equal(MateAmargo!.deaths, 42);
    assert.deepEqual(NuncaEntro, before.NuncaEntro);
  }
  assert.equal(told("data").length, 1);
});

test("un número, un nombre o un UUID raro se saltea, y no se sigue ninguna ruta que salga de un archivo", async (t) => {
  const { players, write, reads } = await watchPlayers(t);
  write(statsFile("MateAmargo"), '{"stats":{"minecraft:custom":{"minecraft:play_time":"1200","minecraft:deaths":-4,"minecraft:mob_kills":1e999,"minecraft:walk_one_cm":{"a":1},"minecraft:swim_one_cm":null,"minecraft:boat_one_cm":500}}}');
  assert.deepEqual(numbers(byName(await players()).MateAmargo!), [0, 0, 5, 0]);
  write("banned-players.json", []);
  write("whitelist.json", []);
  await players();
  reads();
  const entry = (player: SamplePlayer, name: unknown) => ({ name, uuid: sampleId(player), expiresOn: "2026-02-24 18:05:00 +0000" });
  write("usercache.json", [
    null, 7, "hola", [], {},
    entry("MateAmargo", "Mate Amargo"), entry("Lunita22", "<b>hola</b>"), entry("Cactus_7", "UnNombreDemasiadoLargo"), entry("ElZorroDeAntes", 7), entry("RompeTodo99", ""),
    { name: "Trampa", uuid: "../../../../server", expiresOn: "2026-02-24 18:05:00 +0000" },
    { name: "Trampa2", uuid: 5 },
    { name: "__proto__", uuid: sampleId("PampaDev"), expiresOn: "ayer" },
    // Los de Bedrock pueden llevar un punto adelante.
    { ...entry("ElZorro", ".ElZorro"), uuid: sampleId("ElZorro").toUpperCase() },
  ]);
  assert.deepEqual((await players()).map(({ name }) => name).sort(), [".ElZorro", "__proto__"]);
  for (const file of reads()) assert.match(file, /^usercache\.json$|^world\/players\/stats\/[0-9a-f-]{36}\.json$/);
});

test("el mundo es el que dice la configuración del server, si está adentro de su carpeta", async (t) => {
  const { players, write, dir, reads, warnings } = await watchPlayers(t);
  write("banned-players.json", []);
  const names = async () => (await players()).map(({ name }) => name).sort();
  const all = await names();
  renameSync(join(dir, "world"), join(dir, "Mundo nuevo"));
  assert.deepEqual(await names(), []);
  write("server.properties", "white-list=true\nlevel-name=Mundo\\ nuevo\n");
  assert.deepEqual(await names(), all);
  // A medio escribir, vale lo último que se entendió. Si no dice cuál es el mundo, es el de siempre.
  write("server.properties", "");
  assert.deepEqual(await names(), all);
  write("server.properties", "white-list=true\n");
  assert.deepEqual(await names(), []);
  renameSync(join(dir, "Mundo nuevo"), join(dir, "world"));
  assert.deepEqual(await names(), all);

  reads();
  // Afuera hay otro mundo con jugadores, pero no se lo mira.
  const outside = `${dir}-afuera`;
  cpSync(join(dir, "world"), outside, { recursive: true });
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  for (const world of [`../${basename(outside)}`, outside, `world/../../${basename(outside)}`, "..", ".", "a\\u0000b"]) {
    write("server.properties", `white-list=true\nlevel-name=${world}\n`);
    assert.deepEqual(await names(), [], world);
  }
  assert.deepEqual([...new Set(reads())], ["server.properties"]);
  assert.equal(warnings.filter((warning) => /adentro de la carpeta/.test(warning)).length, 1);
});

test("los baneados por nombre figuran desde que los banearon, aunque nunca hayan jugado, y un ban vencido ya no vale", async (t) => {
  const { players, write, dir } = await watchPlayers(t);
  const banned = async () => (await players()).filter(({ status }) => status === "banned").map(({ name, since }) => [name, since]);
  assert.deepEqual(await banned(), [["RompeTodo99", Date.UTC(2026, 0, 29, 18, 30)]]);
  assert.deepEqual(numbers(byName(await players()).RompeTodo99!), [60, 2, 3000, 12]);
  // Aunque el server ya no recuerde su nombre, está en la lista de bans.
  write("usercache.json", []);
  write("whitelist.json", []);
  assert.deepEqual((await players()).map((player) => [player.name, ...numbers(player)]), [["RompeTodo99", 60, 2, 3000, 12]]);
  // Y si tampoco está ahí, puede estar en la lista blanca.
  write("whitelist.json", [{ uuid: sampleId("ElZorro"), name: "ElZorro" }, { uuid: sampleId("RompeTodo99"), name: "ElDeAntes" }]);
  assert.deepEqual((await players()).map(({ name, deaths }) => [name, deaths]).sort(), [["ElZorro", 33], ["RompeTodo99", 2]]);
  cpSync(new URL("samples/server/usercache.json", import.meta.url), join(dir, "usercache.json"));

  const ban = (name: unknown, changes = {}) => ({ uuid: "00000000-0000-4000-8000-0000000000ff", name, created: "2026-01-30 15:00:00 -0300", source: "Server", expires: "forever", reason: "", ...changes });
  write("banned-players.json", [
    // Las mayúsculas no cuentan, y el nombre se ve como lo escribe el jugador.
    ban("mateamargo"),
    ban("Desconocido"),
    ban("Vencido", { expires: "2026-01-31 17:59:59 -0300" }), ban("SinVencer", { expires: "2026-01-31 18:00:01 -0300" }),
    ban("SinFecha", { created: "ayer", expires: null }),
    null, ban("un nombre raro"), ban(7),
    // El server banea al jugador, no al nombre: si se lo cambió, sigue siendo él.
    ban("LunaDeAntes", { uuid: sampleId("Lunita22") }),
  ], T0 - 7 * MIN);
  const at = Date.UTC(2026, 0, 30, 18);
  assert.deepEqual((await banned()).sort(), [["Desconocido", at], ["Lunita22", at], ["MateAmargo", at], ["SinFecha", T0 - 7 * MIN], ["SinVencer", at]]);
  assert.deepEqual(numbers(byName(await players()).MateAmargo!), [3726, 41, 184_000, 1312]);
  assert.deepEqual(numbers(byName(await players()).Desconocido!), [0, 0, 0, 0]);
  assert.equal(byName(await players()).RompeTodo99!.status, "offline");
});

test("dice si la IP de un jugador está baneada y por quién, sin mostrarla nunca", async (t) => {
  const { players, log, write, server, warnings } = await watchPlayers(t);
  const events: ServerEvent[] = [];
  server.subscribe((event) => events.push(event));
  const ips = async () => Object.fromEntries((await players()).map(({ name, ipKnown, ipBan }) => [name, [ipKnown, ipBan]]));
  assert.deepEqual(await ips(), {
    MateAmargo: [false, null], Lunita22: [false, null], Cactus_7: [false, null], ElZorro: [false, null], PampaDev: [false, null],
    // Su nombre está en el motivo del ban de una IP.
    RompeTodo99: [false, "own"],
  });

  await log(
    3,
    ...enters("MateAmargo", "/203.0.113.7:50312"),
    ...enters("ElZorro", "/198.51.100.23:61000"),
    ...enters("Lunita22", "/[2001:db8::7]:50311"),
    // Con las IPs apagadas en el registro, no se conoce. Y lo que alguien escribe en el chat no cuenta.
    ...enters("PampaDev", "IP hidden"),
    "[Async Chat Thread - #0/INFO]: <MateAmargo> Cactus_7[/198.51.100.23:61000] logged in with entity id 9 at (0, 0, 0)",
  );
  const known = await ips();
  assert.deepEqual([known.MateAmargo, known.ElZorro, known.Lunita22, known.PampaDev, known.Cactus_7], [[true, null], [true, "other"], [true, null], [false, null], [false, null]]);

  const ban = (ip: unknown, changes = {}) => ({ ip, created: "2026-01-30 15:00:00 +0000", source: "Server", expires: "forever", reason: "Banned by an operator.", ...changes });
  write("banned-ips.json", [
    ban("203.0.113.7", { reason: "mateamargo: por las dudas" }),
    ban("198.51.100.23", { expires: "2026-01-31 20:59:59 +0000" }),
    // La misma IP, escrita de otra forma.
    ban("2001:DB8:0:0:0:0:0:7"),
    null, ban(7), ban("cualquier cosa"), ban("203.0.113.99", { reason: 5 }),
  ]);
  const later = await ips();
  assert.deepEqual([later.MateAmargo, later.ElZorro, later.Lunita22, later.RompeTodo99], [[true, "own"], [true, null], [true, "other"], [false, null]]);

  assert.ok(events.length > 0);
  assert.doesNotMatch(JSON.stringify([await players(), events, warnings]), /203\.0\.113|198\.51\.100|2001:db8/i);
});

test("la lista blanca se lee, con quiénes figuran y si está prendida, y se avisa cuando cambia", async (t) => {
  const { server, socketPath, write, dir } = await watchPlayers(t);
  const events: ServerEvent[] = [];
  server.subscribe((event) => events.push(event));
  const news = () => events.splice(0).filter(({ type }) => type === "whitelist");
  const whitelist = async () => {
    await server.readPlayers();
    return (await ask(socketPath, "whitelist.get")).data;
  };
  const both = ["MateAmargo", "Lunita22"];
  assert.deepEqual(await whitelist(), { enabled: true, names: both });
  assert.deepEqual(news(), []);

  write("server.properties", "white-list=false\n");
  assert.deepEqual(await whitelist(), { enabled: false, names: both });
  assert.deepEqual(news(), [{ type: "whitelist", whitelist: { enabled: false, names: both } }]);
  write("whitelist.json", [{ uuid: sampleId("ElZorro"), name: "ElZorro" }, { uuid: sampleId("ElZorroDeAntes"), name: "ElZorro" }, { name: "NuncaJugo" }, null, { name: "un nombre raro" }]);
  assert.deepEqual(await whitelist(), { enabled: false, names: ["ElZorro", "NuncaJugo"] });
  assert.equal(news().length, 1);

  // A medio escribir queda como estaba. Si el server la borró, está vacía.
  write("whitelist.json", '[{"uuid":');
  write("server.properties", "white-l");
  assert.deepEqual(await whitelist(), { enabled: false, names: ["ElZorro", "NuncaJugo"] });
  assert.deepEqual(news(), []);
  rmSync(join(dir, "whitelist.json"));
  assert.deepEqual(await whitelist(), { enabled: false, names: [] });
});

test("si no se sabe cómo está la lista blanca, lo dice en vez de inventar", async (t) => {
  for (const [file, content] of [["server.properties", ""], ["whitelist.json", "[{"]] as const) {
    const { server, socketPath } = await watchPlayers(t, { [file]: content });
    await server.readPlayers();
    assert.deepEqual(await ask(socketPath, "whitelist.get"), { id: 1, ok: true, data: null }, file);
  }
});
