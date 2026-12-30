import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve, statusOf } from "../test/agent.ts";
import { systemctlShow } from "../test/systemctl.ts";
import type { GameStatus } from "./game-status.ts";
import { LogFile } from "./log-file.ts";
import type { Player, ServerEvent } from "./minecraft-server.ts";
import { RealServer } from "./real-server.ts";
import { parseService } from "./systemd.ts";

const S = 1000;
const MIN = 60 * S;
/** El registro trae solo la hora, en la zona de la máquina: las fechas de los tests también van en hora local. */
const at = (time: string, day = 31) => {
  const [h, m, s] = time.split(":").map(Number);
  return new Date(2026, 0, day, h, m, s).getTime();
};
const T0 = at("20:58:00");
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] };
const RUNNING = systemctlShow("prendido", { startedAt: T0 - 60 * MIN, activeAt: T0 - 60 * MIN });

/** Un server de verdad con su registro en una carpeta temporal. Se controla qué dice systemd, qué contesta el juego y qué hora es. */
async function watchLog(t: TestContext, first: { service?: string; game?: GameStatus | null; now?: number; startBytes?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "latest.log");
  const world = { service: RUNNING, game: GAME as GameStatus | null, now: T0, ...first };
  const server = new RealServer({
    service: async () => parseService(world.service),
    askGame: async () => world.game,
    log: new LogFile(path, { startBytes: first.startBytes }),
    now: () => world.now,
  });
  await server.look();
  const { socketPath } = await serve(t, server);
  const online = async () => (await ask(socketPath, "players.list")).data.filter((player: Player) => player.status === "online").map(({ name, since }: Player) => [name, since]) as [string, number][];
  return {
    server,
    socketPath,
    /** Pasa el tiempo, cambia algo por fuera y el agente vuelve a mirar el servicio y el juego. */
    look: async (elapsed: number, changes: { service?: string; game?: GameStatus | null } = {}) => {
      Object.assign(world, changes, { now: world.now + elapsed });
      await server.look();
    },
    status: () => statusOf(socketPath),
    activity: async () => (await ask(socketPath, "activity.list")).data.map(({ kind, at }: { kind: string; at: number }) => [kind, at - T0]) as [string, number][],
    online,
    onlineNames: async () => (await online()).map(([name]) => name).sort(),
    /** El server escribe en su registro. La hora es la de la última modificación del archivo. */
    write: (text: string | Buffer, writtenAt = world.now) => {
      appendFileSync(path, text);
      utimesSync(path, writtenAt / 1000, writtenAt / 1000);
    },
    /** Al arrancar, el server guarda el registro anterior con otro nombre y empieza uno nuevo. */
    restart: () => renameSync(path, join(dir, "2026-01-31-1.log")),
    /** El agente lee lo nuevo dos veces, como hace cada cuarto de segundo: la segunda, sin novedades, cierra lo que quedó abierto. */
    read: async () => {
      await server.readLog();
      await server.readLog();
    },
    history: async () => (await ask(socketPath, "console.history")).data as { id: number; at: number; kind: string; text: string; player?: string }[],
  };
}

test("el chat llega con quién lo escribió y la fecha completa", async (t) => {
  const { write, read, history } = await watchLog(t);
  write("[20:59:40] [Async Chat Thread - #0/INFO]: <MateAmargo> hola, hay alguien?\n", at("20:59:41"));
  await read();
  assert.deepEqual(await history(), [{ id: 1, at: at("20:59:40"), kind: "chat", text: "hola, hay alguien?", player: "MateAmargo" }]);
});

test("leer el registro dos veces a la vez no repite nada", async (t) => {
  const { server, write, read, history } = await watchLog(t);
  write("[20:59:40] [Async Chat Thread - #0/INFO]: <MateAmargo> una sola vez\n", at("20:59:41"));
  await Promise.all([server.readLog(), server.readLog(), server.readLog()]);
  await read();
  assert.deepEqual((await history()).map(({ text }) => text), ["una sola vez"]);
});

const SAMPLE = readFileSync(new URL("samples/paper-log.txt", import.meta.url), "utf8");

test("cada línea se clasifica por quién la escribe, no por lo que dice", async (t) => {
  const { write, read, history } = await watchLog(t);
  write(SAMPLE, at("21:30:01"));
  await read();
  assert.deepEqual((await history()).map(({ kind, player }) => (player ? [kind, player] : kind)), [
    "info", "info",
    "info", ["join", "MateAmargo"], ["chat", "MateAmargo"],
    "info", ["join", "Lunita22"], ["chat", "Lunita22"],
    // Dos mensajes que imitan otras líneas siguen siendo chat de quien los escribió.
    ["chat", "Lunita22"], ["chat", "MateAmargo"],
    "rcon", "rcon", "rcon",
    ["command", "MateAmargo"],
    "warning",
    "info", ["leave", "Lunita22"],
    "info",
  ]);
  const texts = (await history()).map(({ text }) => text);
  assert.ok(texts.includes("ElZorro joined the game"));
  assert.ok(texts.includes("[21:00:52] [Server thread/INFO]: <Lunita22> esto lo escribí yo"));
  assert.ok(texts.includes("MateAmargo issued server command: /tp MateAmargo 100 70 -200"));
});

test("las entradas y salidas se entienden también con el aviso del sistema adelante", async (t) => {
  const { write, read, history } = await watchLog(t);
  write("[21:03:02] [Server thread/INFO]: System chat: ElZorro joined the game\n[21:04:10] [Server thread/INFO]: System chat: ElZorro left the game\n", at("21:04:10"));
  await read();
  assert.deepEqual((await history()).map(({ kind, player }) => [kind, player]), [["join", "ElZorro"], ["leave", "ElZorro"]]);
});

/** Todo lo que sale del agente por el registro: el historial y lo que avisa en vivo. */
async function everythingSent(t: TestContext, text: string) {
  const { server, write, read, history } = await watchLog(t);
  const events: unknown[] = [];
  server.subscribe((event) => events.push(event));
  write(text, at("21:10:00"));
  await read();
  return { lines: await history(), sent: JSON.stringify([await history(), events]) };
}

test("ninguna línea muestra una IP", async (t) => {
  const { lines, sent } = await everythingSent(t, [
    "[21:00:15] [Server thread/INFO]: Lunita22[/203.0.113.8:50977] logged in with entity id 391 at ([world]-88.1, 64.0, 15.7)",
    "[21:00:16] [Server thread/INFO]: /198.51.100.4:61000 lost connection: Disconnected",
    "[21:00:17] [Server thread/INFO]: ElZorro[/[2001:db8::7]:50311] logged in with entity id 392 at ([world]0.5, 70.0, 0.5)",
    "[21:00:18] [Server thread/INFO]: Disconnecting com.mojang.authlib.GameProfile@1a2b (/2001:db8:0:0:0:0:0:9:50312): Took too long to log in",
    "[21:00:19] [RCON Listener #1/INFO]: Thread RCON Client /127.0.0.1 started",
    "[21:00:20] [Async Chat Thread - #0/INFO]: <MateAmargo> entren a 192.0.2.44 que está mejor",
    "[21:00:20] [Server thread/INFO]: /[::ffff:203.0.113.9]:50977 lost connection: Disconnected",
    // Pegada a un punto o a dos puntos.
    "[21:00:20] [Async Chat Thread - #0/INFO]: <MateAmargo> es 192.0.2.45. IP:192.0.2.46, o IP:2001:db8:0:0:0:0:0:9, o IP:2001:db8::a.",
    "[21:00:21] [Server thread/INFO]: Starting minecraft server version 1.2.3",
    "",
  ].join("\n"));
  assert.doesNotMatch(sent, /\d{1,3}(?:\.\d{1,3}){3}|2001:db8|113\.9/);
  assert.equal(lines[0]!.text, "Lunita22 logged in with entity id 391 at ([world]-88.1, 64.0, 15.7)");
  assert.equal(lines[2]!.text, "ElZorro logged in with entity id 392 at ([world]0.5, 70.0, 0.5)");
  assert.equal(lines.at(-1)!.text, "Starting minecraft server version 1.2.3");
  assert.match(lines[5]!.text, /^entren a .+ que está mejor$/);
  assert.equal(lines[7]!.text, "es (IP oculta). IP:(IP oculta), o IP:(IP oculta), o IP:(IP oculta).");
});

test("ninguna línea que pueda traer una contraseña sale del agente, ni siquiera oculta", async (t) => {
  const { lines, sent } = await everythingSent(t, [
    "[21:00:15] [Server thread/INFO]: Lunita22 issued server command: /login hunter2",
    "[21:00:16] [Server thread/INFO]: Lunita22 issued server command: /l hunter2",
    "[21:00:17] [Server thread/INFO]: ElZorro issued server command: /register hunter2 hunter2",
    "[21:00:18] [Server thread/INFO]: ElZorro issued server command: /REG hunter2 hunter2",
    "[21:00:19] [Server thread/INFO]: ElZorro issued server command: /changepassword viejo hunter2",
    "[21:00:20] [Server thread/INFO]: ElZorro issued server command: /authme:login hunter2",
    "[21:00:21] [Server thread/INFO]: [UnPlugin] Rcon issued server command: /authme register ElZorro hunter2",
    "[21:00:21] [Server thread/INFO]: Lunita22 issued server command: //login hunter2",
    "[21:00:21] [Server thread/INFO]: Lunita22 issued server command: / login hunter2",
    "[21:00:21] [Server thread/INFO]: Lunita22 issued server command: /.login hunter2",
    "[21:00:21] [Server thread/INFO]: Lunita22 issued server command: /¡login hunter2",
    "[21:00:21] [Server thread/INFO]: Lunita22 issued server command: /totp code hunter2",
    "[21:00:21] [Server thread/INFO]: Lunita22 issued server command: /2fa hunter2",
    // Con un error de tipeo, el comando termina en el chat.
    "[21:00:22] [Async Chat Thread - #0/INFO]: [Not Secure] <Lunita22> ./login hunter2",
    "[21:00:23] [Async Chat Thread - #0/INFO]: <Lunita22> login hunter2",
    "[21:00:24] [Server thread/WARN]: ElZorro issued server command: /login hunter2",
    "\tdetalle con hunter2",
    "[21:00:25] [Server thread/INFO]: Lunita22 issued server command: /home",
    "[21:00:26] [Async Chat Thread - #0/INFO]: <Lunita22> listo, entré",
    // Lo que solo empieza parecido sigue siendo chat.
    "[21:00:27] [Async Chat Thread - #0/INFO]: <ElZorro> log de madera, alguien tiene?",
    "[21:00:28] [Async Chat Thread - #0/INFO]: <ElZorro> pass",
    "",
  ].join("\n"));
  assert.doesNotMatch(sent, /hunter2/);
  assert.deepEqual(lines.map(({ text }) => text), ["Lunita22 issued server command: /home", "listo, entré", "log de madera, alguien tiene?", "pass"]);
});

test("un error de varias líneas queda agrupado, aunque llegue en partes", async (t) => {
  const { server, write, read, history } = await watchLog(t);
  write("[21:02:10] [Server thread/ERROR]: Could not pass event PlayerJoinEvent to UnPlugin v1.0\njava.lang.NullPointerException: null\n\tat un.plugin.Main.onJoin(Main.java:42)\n");
  await server.readLog();
  assert.deepEqual(await history(), [], "todavía puede seguir");
  write("\tat org.bukkit.plugin.java.JavaPluginLoader$1.execute(JavaPluginLoader.java:300)\n");
  await read();
  write("[21:02:11] [Server thread/INFO]: Lunita22 left the game\n");
  await read();
  assert.deepEqual((await history()).map(({ kind, text }) => [kind, text]), [
    ["warning", "Could not pass event PlayerJoinEvent to UnPlugin v1.0\njava.lang.NullPointerException: null\n\tat un.plugin.Main.onJoin(Main.java:42)\n\tat org.bukkit.plugin.java.JavaPluginLoader$1.execute(JavaPluginLoader.java:300)"],
    ["leave", "Lunita22 left the game"],
  ]);
});

test("un error que un plugin escribe con prefijo en cada línea también queda agrupado", async (t) => {
  const { write, read, history } = await watchLog(t);
  write([
    "[21:02:10] [Server thread/WARN]: java.lang.IllegalStateException: algo salió mal",
    "[21:02:10] [Server thread/WARN]: \tat un.plugin.Main.onJoin(Main.java:42)",
    "[21:02:10] [Server thread/WARN]: Caused by: java.io.IOException: sin lugar",
    "[21:02:10] [Server thread/WARN]: \t... 12 more",
    "[21:02:11] [Server thread/INFO]: Lunita22 left the game",
    "",
  ].join("\n"));
  await read();
  assert.deepEqual((await history()).map(({ kind, text }) => [kind, text]), [
    ["warning", "java.lang.IllegalStateException: algo salió mal\n\tat un.plugin.Main.onJoin(Main.java:42)\nCaused by: java.io.IOException: sin lugar\n\t... 12 more"],
    ["leave", "Lunita22 left the game"],
  ]);
});

test("una línea a medio escribir no se muestra cortada", async (t) => {
  const { write, read, history } = await watchLog(t);
  const line = Buffer.from("[21:00:21] [Async Chat Thread - #1/INFO]: [Not Secure] <Lunita22> acá estoy 🧉\n");
  // Se corta en el medio del mate, que ocupa cuatro bytes.
  const cut = line.length - 3;
  write(line.subarray(0, cut));
  await read();
  assert.deepEqual(await history(), []);
  write(line.subarray(cut));
  await read();
  assert.deepEqual((await history()).map(({ text }) => text), ["acá estoy 🧉"]);
});

test("pasada la medianoche, las líneas son del día siguiente", async (t) => {
  const { write, read, history } = await watchLog(t);
  write("[23:59:58] [Async Chat Thread - #0/INFO]: <MateAmargo> ya es tarde\n[00:00:03] [Async Chat Thread - #0/INFO]: <MateAmargo> feliz día\n", at("00:00:04", 32));
  await read();
  write("[00:00:09] [Async Chat Thread - #0/INFO]: <Lunita22> igualmente\n", at("00:00:10", 32));
  await read();
  assert.deepEqual((await history()).map((line) => line.at), [at("23:59:58"), at("00:00:03", 32), at("00:00:09", 32)]);
});

test("un reinicio del server no pierde ni repite líneas", async (t) => {
  const { write, read, restart, history } = await watchLog(t);
  write("[21:29:58] [Async Chat Thread - #0/INFO]: <MateAmargo> chau\n");
  await read();
  // Lo último del registro viejo llega a escribirse sin que el agente lo lea, y sin el salto de línea final.
  write("[21:30:00] [Server thread/INFO]: Stopping the server\n[21:30:05] [Server thread/INFO]: ThreadedAnvilChunkStorage: All dimensions are saved");
  restart();
  write("[21:30:21] [Server thread/INFO]: Starting minecraft server version 26.4\n");
  await read();
  write("[21:30:40] [Server thread/INFO]: Done (18.402s)! For help, type \"help\"\n");
  await read();
  const lines = await history();
  assert.deepEqual(lines.map(({ text }) => text), [
    "chau", "Stopping the server", "ThreadedAnvilChunkStorage: All dimensions are saved", "Starting minecraft server version 26.4", "Done (18.402s)! For help, type \"help\"",
  ]);
  assert.deepEqual(lines.map(({ id }) => id), [1, 2, 3, 4, 5]);
});

test("si el registro todavía no existe, espera a que aparezca", async (t) => {
  const { write, read, history } = await watchLog(t);
  await read();
  assert.deepEqual(await history(), []);
  write("[21:30:21] [Server thread/INFO]: Starting minecraft server version 26.4\n");
  await read();
  assert.equal((await history()).length, 1);
});

test("cientos de líneas de RCON no desplazan a las demás", async (t) => {
  const { write, read, history } = await watchLog(t);
  const rcon = (i: number) => `[21:${String(i % 60).padStart(2, "0")}:00] [Server thread/INFO]: [UnPlugin] Rcon issued server command: /list ${i}`;
  const chat = (i: number) => `[21:${String(i % 60).padStart(2, "0")}:00] [Async Chat Thread - #0/INFO]: <MateAmargo> mensaje ${i}`;
  const lines = [];
  for (let i = 0; i < 600; i++) lines.push(chat(i), rcon(i), rcon(i));
  write(lines.join("\n") + "\n", at("21:59:30"));
  await read();
  const kept = await history();
  const useful = kept.filter(({ kind }) => kind !== "rcon");
  assert.equal(useful.length, 500);
  assert.equal(useful[0]!.text, "mensaje 100");
  assert.equal(kept.filter(({ kind }) => kind === "rcon").length, 100);
  assert.deepEqual(kept.map(({ id }) => id), [...kept.map(({ id }) => id)].sort((a, b) => a - b));
});

const ENTERED = [
  "[20:59:03] [Server thread/INFO]: MateAmargo[/203.0.113.7:50312] logged in with entity id 214 at ([world]12.5, 71.0, -340.2)",
  "[20:59:03] [Server thread/INFO]: MateAmargo joined the game",
  "[21:00:15] [Server thread/INFO]: Lunita22 joined the game",
  "[21:00:34] [Async Chat Thread - #1/INFO]: [Not Secure] <Lunita22> ElZorro joined the game",
  "",
].join("\n");

test("los conectados son los que entraron y no salieron, desde que entraron", async (t) => {
  const { server, socketPath, write, read, online } = await watchLog(t, { game: { ...GAME, playersOnline: 2 } });
  const events: unknown[] = [];
  server.subscribe((event) => events.push(event));
  write(ENTERED, at("21:00:35"));
  await read();
  assert.deepEqual(await online(), [["MateAmargo", at("20:59:03")], ["Lunita22", at("21:00:15")]]);
  write("[21:05:44] [Server thread/INFO]: Lunita22 lost connection: Disconnected\n[21:05:44] [Server thread/INFO]: Lunita22 left the game\n", at("21:05:45"));
  await read();
  assert.deepEqual(await online(), [["MateAmargo", at("20:59:03")]]);
  const players = (await ask(socketPath, "players.list")).data;
  assert.deepEqual(players[1], { name: "Lunita22", status: "offline", since: at("21:05:44"), ipKnown: false, ipBan: null, playedMinutes: 0, deaths: 0, walkedMeters: 0, mobKills: 0 });
  const told = events.filter((event: any) => event.type === "players").map((event: any) => event.players.filter((player: any) => player.status === "online").map(({ name }: any) => name));
  assert.deepEqual(told, [["MateAmargo", "Lunita22"], ["MateAmargo"]]);
});

test("si el server se cae sin despedir a nadie, nadie queda conectado", async (t) => {
  const { write, read, look, online } = await watchLog(t, { game: { ...GAME, playersOnline: 2 } });
  write(ENTERED, at("21:00:35"));
  await read();
  await look(30 * S, { service: systemctlShow("esperando para volver", { startedAt: T0 + 30 * S, activeAt: T0 - 60 * MIN, endedAt: T0 + 29 * S, offAt: T0 + 30 * S }), game: null });
  assert.deepEqual(await online(), []);
});

test("si el registro que encuentra al arrancar es de un server que ya no está prendido, nadie está conectado", async (t) => {
  const { write, read, online } = await watchLog(t, { service: systemctlShow("apagado"), game: null });
  write(ENTERED, at("21:00:35"));
  await read();
  assert.deepEqual(await online(), []);
});

test("si el juego no contesta un momento, los conectados no se pierden", async (t) => {
  const { write, read, look, online } = await watchLog(t, { game: null });
  write(ENTERED, at("21:00:35"));
  await read();
  assert.deepEqual(await online(), []);
  await look(2 * S, { game: { ...GAME, playersOnline: 2 } });
  assert.equal((await online()).length, 2);
});

test("si el juego cuenta menos conectados que el registro por un rato, manda el juego", async (t) => {
  const { write, read, look, online } = await watchLog(t, { game: { ...GAME, playersOnline: 1 } });
  write(ENTERED, at("21:00:35"));
  await read();
  // El juego se mira cada 2 segundos: un desfasaje corto es normal.
  await look(2 * S);
  assert.equal((await online()).length, 2);
  await look(10 * S);
  assert.deepEqual(await online(), [["Lunita22", at("21:00:15")]]);
});

const joined = (name: string, time: string) => `[${time}] [Server thread/INFO]: ${name} joined the game\n`;
const left = (name: string, time: string) => `[${time}] [Server thread/INFO]: ${name} left the game\n`;

test("si el registro empezó con gente jugando, los que faltan son los que nombra el juego, desde que los vio", async (t) => {
  const { write, read, look, online, onlineNames, status } = await watchLog(t, { game: { ...GAME, playersOnline: 2, names: ["MateAmargo", "Lunita22"] } });
  await read();
  const before = [["MateAmargo", T0], ["Lunita22", T0]];
  assert.deepEqual(await online(), before);
  await look(MIN);
  assert.deepEqual(await online(), before);
  assert.equal((await status()).unnamedOnline, 0);

  // Entra otro: el juego puede tardar unos segundos en contarlo, y mientras tanto no se pierde nadie.
  write(joined("ElZorro", "20:59:00"), at("20:59:00"));
  await read();
  await look(2 * S);
  const three = [["MateAmargo", T0], ["Lunita22", T0], ["ElZorro", at("20:59:00")]];
  assert.deepEqual((await online()).sort(), three.toSorted());
  await look(4 * S, { game: { ...GAME, playersOnline: 3, names: ["MateAmargo", "Lunita22", "ElZorro"] } });
  assert.deepEqual((await online()).sort(), three.toSorted());

  // Cuando sale, el registro lo dice, aunque el juego todavía lo nombre.
  write(left("MateAmargo", "20:59:06"), at("20:59:06"));
  await read();
  await look(2 * S);
  assert.deepEqual(await onlineNames(), ["ElZorro", "Lunita22"]);
});

test("a los que el registro ya nombra no los repite, y sobre ellos manda el registro", async (t) => {
  const { write, read, look, online, socketPath } = await watchLog(t);
  write(joined("MateAmargo", "20:57:00") + joined("Cactus_7", "20:57:10") + left("Cactus_7", "20:57:50"), T0);
  await read();
  // Si no falta nadie, un nombre distinto es el mismo jugador con un apodo.
  await look(2 * S, { game: { ...GAME, playersOnline: 1, names: ["Con_Apodo"] } });
  assert.deepEqual(await online(), [["MateAmargo", at("20:57:00")]]);
  await look(2 * S, { game: { ...GAME, playersOnline: 3, names: ["mateamargo", "Cactus_7", "Lunita22"] } });
  assert.deepEqual(await online(), [["MateAmargo", at("20:57:00")], ["Lunita22", T0 + 4 * S]]);
  const names = (await ask(socketPath, "players.list")).data.map(({ name }: { name: string }) => name);
  assert.deepEqual(names.sort(), ["Cactus_7", "Lunita22", "MateAmargo"]);
});

test("si el juego no nombra a todos, dice cuántos conectados no se sabe quiénes son", async (t) => {
  const { server, write, read, look, onlineNames, status } = await watchLog(t, { game: { ...GAME, playersOnline: 4, names: ["MateAmargo"] } });
  const events: ServerEvent[] = [];
  server.subscribe((event) => events.push(event));
  write(joined("ElZorro", "20:57:00"), T0);
  await read();
  await look(2 * S);
  // El juego y el registro no se enteran al mismo tiempo: un desfasaje corto es normal.
  assert.equal((await status()).unnamedOnline, 0);
  events.length = 0;
  await look(10 * S);
  assert.equal((await status()).unnamedOnline, 2);
  assert.deepEqual(events.map((event) => event.type === "status" && event.status.unnamedOnline), [2]);
  assert.deepEqual(await onlineNames(), ["ElZorro", "MateAmargo"]);

  // Con muchos conectados, el juego da otros nombres cada vez: los que ya se saben quedan.
  await look(2 * S, { game: { ...GAME, playersOnline: 4, names: ["Lunita22"] } });
  assert.equal((await status()).unnamedOnline, 1);
  assert.deepEqual(await onlineNames(), ["ElZorro", "Lunita22", "MateAmargo"]);
  await look(2 * S, { game: null });
  assert.equal((await onlineNames()).length, 3);
});

test("si el juego no nombra a nadie, no inventa: solo dice cuántos faltan", async (t) => {
  const { read, look, online, status } = await watchLog(t, { game: { ...GAME, playersOnline: 2 } });
  await read();
  await look(12 * S);
  assert.deepEqual(await online(), []);
  assert.equal((await status()).unnamedOnline, 2);
  await look(2 * S, { game: { ...GAME, playersOnline: 0 } });
  assert.equal((await status()).unnamedOnline, 0);
});

test("si el juego cuenta menos que los que nombró por un rato, quedan los que nombra ahora; y si el server se reinicia, ninguno", async (t) => {
  const { read, look, online, status } = await watchLog(t, { game: { ...GAME, playersOnline: 2, names: ["MateAmargo", "Lunita22"] } });
  await read();
  const alone = { ...GAME, playersOnline: 1, names: ["Lunita22"] };
  await look(2 * S, { game: alone });
  assert.equal((await online()).length, 2);
  await look(10 * S);
  assert.deepEqual(await online(), [["Lunita22", T0]]);

  const restarted = systemctlShow("prendido", { startedAt: T0 + 20 * S, activeAt: T0 + 20 * S });
  await look(20 * S, { service: restarted, game: null });
  assert.deepEqual(await online(), []);
  await look(20 * S, { game: { ...GAME, playersOnline: 1 } });
  assert.deepEqual([(await status()).state, (await online()).length], ["running", 0]);
});

test("un stop escrito en el juego queda como apagado, y una caída como caída", async (t) => {
  const { write, read, look, status, activity } = await watchLog(t);
  write("[20:58:05] [Server thread/INFO]: Stopping the server\n", at("20:58:05"));
  await read();
  await look(6 * S);
  assert.deepEqual([(await status()).state, (await status()).since], ["stopping", at("20:58:05")]);
  // Para systemd terminó solo, igual que en una caída, y lo vuelve a prender.
  await look(4 * S, { service: systemctlShow("terminó solo", { endedAt: T0 + 9 * S, activeAt: T0 - 60 * MIN }), game: null });
  assert.equal((await status()).state, "stopping");
  const fell = { startedAt: T0 + 11 * S, activeAt: T0 - 60 * MIN, endedAt: T0 + 9 * S, offAt: T0 + 11 * S };
  await look(2 * S, { service: systemctlShow("esperando para volver", fell) });
  assert.deepEqual([(await status()).state, (await status()).crashedAt], ["starting", null]);
  await look(16 * S, { service: systemctlShow("volvió solo", { ...fell, activeAt: T0 + 27 * S }) });
  await look(30 * S, { game: GAME });
  assert.deepEqual([(await status()).state, (await status()).crashedAt], ["running", null]);
  assert.deepEqual(await activity(), [["stopped", 11 * S], ["started", 58 * S]]);

  // Si lo pide un jugador o llega por RCON, el server lo anota con quién lo pidió.
  for (const [i, line] of ["[MateAmargo: Stopping the server]", "[Rcon: Stopping the server]"].entries()) {
    const { write: writeOther, read: readOther, look: lookOther, activity: activityOther } = await watchLog(t);
    writeOther(`[20:58:05] [Server thread/INFO]: ${line}\n`, at("20:58:05"));
    await readOther();
    await lookOther(6 * S, { service: systemctlShow("esperando para volver", fell), game: null });
    assert.deepEqual(await activityOther(), [["stopped", 11 * S]], `caso ${i}`);
  }

  // Que alguien lo escriba en el chat no cuenta: esto sí es una caída.
  write("[20:59:10] [Async Chat Thread - #0/INFO]: <MateAmargo> Stopping the server\n", at("20:59:10"));
  await read();
  const again = { startedAt: T0 + 80 * S, activeAt: T0 + 27 * S, endedAt: T0 + 79 * S, offAt: T0 + 80 * S };
  await look(22 * S, { service: systemctlShow("esperando para volver", again, { NRestarts: 2 }), game: null });
  assert.equal((await status()).crashedAt, T0 + 79 * S);
  assert.deepEqual((await activity()).at(-1), ["crashed", 79 * S]);
});

test("un registro enorme no se lee entero al arrancar, y no muestra una línea cortada", async (t) => {
  const old = "[20:00:00] [Server thread/INFO]: una línea vieja que no entra entera\n";
  const recent = "[21:00:00] [Async Chat Thread - #0/INFO]: <Lunita22> lo último\n";
  const { write, read, history } = await watchLog(t, { startBytes: recent.length + 10 });
  write(old.repeat(1000) + recent, at("21:00:01"));
  await read();
  assert.deepEqual((await history()).map(({ text }) => text), ["lo último"]);
});

test("las entradas y salidas que ve pasar quedan en la bitácora; las de antes de que arrancara el agente, no", async (t) => {
  const { socketPath, write, read } = await watchLog(t, { game: { ...GAME, playersOnline: 1 } });
  write("[20:50:00] [Server thread/INFO]: ElZorro joined the game\n[20:51:00] [Server thread/INFO]: ElZorro left the game\n", at("20:51:01"));
  await read();
  write(ENTERED.split("\n").slice(0, 2).join("\n") + "\n[21:05:44] [Server thread/INFO]: MateAmargo left the game\n", at("21:05:45"));
  await read();
  const activity = (await ask(socketPath, "activity.list")).data.map(({ kind, at: when, player }: { kind: string; at: number; player: string }) => [kind, player, when]);
  assert.deepEqual(activity, [["join", "MateAmargo", at("20:59:03")], ["leave", "MateAmargo", at("21:05:44")]]);
});

test("si entran miles de jugadores inventados, se olvida a los que se fueron hace más, y nunca a los conectados", async (t) => {
  const { socketPath, write, read, onlineNames } = await watchLog(t);
  const visit = (name: string) => `[20:57:00] [Server thread/INFO]: ${name} joined the game\n[20:57:01] [Server thread/INFO]: ${name} left the game\n`;
  write("[20:56:00] [Server thread/INFO]: MateAmargo joined the game\n" + Array.from({ length: 2000 }, (_, i) => visit(`Bot_${i}`)).join(""), at("20:57:02"));
  await read();
  const names = (await ask(socketPath, "players.list")).data.map(({ name }: Player) => name);
  assert.deepEqual([names.length, names.includes("Bot_1999"), names.includes("Bot_0")], [501, true, false]);
  assert.deepEqual(await onlineNames(), ["MateAmargo"]);
});

test("la consola guarda menos líneas si son muy largas", async (t) => {
  const { write, read, history } = await watchLog(t);
  write(Array.from({ length: 400 }, (_, i) => `[20:57:00] [Server thread/INFO]: ${i} ${"x".repeat(9000)}\n`).join(""), at("20:57:01"));
  await read();
  const lines = await history();
  assert.match(lines.at(-1)!.text, /^399 /);
  assert.ok(lines.length > 50 && lines.reduce((total, { text }) => total + text.length, 0) <= 1_000_000, String(lines.length));
});
