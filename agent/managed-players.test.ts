import assert from "node:assert/strict";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { container, startFakeDocker } from "../test/fake-docker.ts";
import { copySampleServer } from "../test/sample-server.ts";
import { ServerContainer } from "./container.ts";
import type { GameStatus } from "./game-status.ts";
import { LogFile } from "./log-file.ts";
import { ManagedServer } from "./managed-server.ts";
import type { Player, Whitelist } from "./minecraft-server.ts";
import { PlayerFiles } from "./player-files.ts";

const S = 1000;
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] };

/** Un server en un Docker de mentira, con una copia de la carpeta inventada. Hace caso a los comandos como el verdadero: cambia sus archivos y su registro. */
async function play(t: TestContext, files: Record<string, string> = {}) {
  const docker = await startFakeDocker(t);
  docker.container = container("prendido", { startedAt: Date.now() - 60 * S });
  const { dir, write } = copySampleServer();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) write(file, content);
  const log = (...messages: string[]) => {
    for (const message of messages) appendFileSync(join(dir, "latest.log"), `[${new Date().toTimeString().slice(0, 8)}] [Server thread/INFO]: ${message}\n`);
  };
  const online = new Set<string>();
  const game = {
    /** Si le hace caso a los comandos. Otro plugin los puede reemplazar. */
    obeys: true,
    /** Los comandos que no hacen lo que se espera. */
    replaced: [] as string[],
    /** Lo que tarda en hacerles caso. */
    lateMs: 0,
    join: (name: string, address = "203.0.113.7") => {
      online.add(name);
      log(`${name}[/${address}:53214] logged in with entity id 214 at ([world]12.5, 71.0, -340.2)`, `${name} joined the game`);
    },
    leave: (name: string, why: string) => {
      if (online.delete(name)) log(`${name} lost connection: ${why}`, `${name} left the game`);
    },
  };
  /** Una de las listas del server, que escribe entera cada vez que cambia. */
  const list = (file: string) => {
    type Entry = Record<string, string>;
    const read = (): Entry[] => JSON.parse(readFileSync(join(dir, file), "utf8"));
    return {
      add: (entry: Entry) => write(file, [...read(), { created: "2026-01-31 18:30:00 +0000", source: "Server", expires: "forever", ...entry }]),
      remove: (key: string, value: string) => write(file, read().filter((entry) => entry[key]!.toLowerCase() !== value.toLowerCase())),
    };
  };
  const names = list("banned-players.json");
  const addresses = list("banned-ips.json");
  const listed = list("whitelist.json");
  const whitelist: Record<string, (name: string) => void> = {
    on: () => write("server.properties", "white-list=true\n"),
    off: () => write("server.properties", "white-list=false\n"),
    add: (name) => listed.add({ uuid: `id de ${name}`, name }),
    remove: (name) => listed.remove("name", name),
  };
  const commands: Record<string, (name: string, rest: string) => void> = {
    "minecraft:kick": (name, reason) => game.leave(name, reason || "Kicked by an operator"),
    "minecraft:ban": (name, reason) => {
      names.add({ uuid: `id de ${name}`, name, reason: reason || "Banned by an operator" });
      game.leave(name, "You are banned from this server");
    },
    "minecraft:pardon": (name) => names.remove("name", name),
    "minecraft:whitelist": (what, name) => whitelist[what]!(name),
    "minecraft:ban-ip": (ip, reason) => addresses.add({ ip, reason }),
    "minecraft:pardon-ip": (ip) => addresses.remove("ip", ip),
  };
  docker.onLine = (line) => {
    const [, command, name = "", rest = ""] = /^(\S+) ?(\S*) ?(.*)$/.exec(line)!;
    if (game.obeys && !game.replaced.includes(command!) && commands[command!]) setTimeout(() => commands[command!]!(name, rest), game.lateMs);
    else log("Unknown or incomplete command. See below for error");
  };
  const own = new ServerContainer({ socketPath: docker.socketPath, name: "server-de-prueba" });
  const server = new ManagedServer({
    service: () => own.look(),
    askGame: async () => ({ ...GAME, playersOnline: online.size }),
    silentAs: "docker_silent",
    log: new LogFile(join(dir, "latest.log")),
    playerFiles: new PlayerFiles(dir),
    isShared: (address) => own.isShared(address),
  }, own, { options: async () => ({ dir, port: 25999, rconPort: null, memory: "1G" }), confirmMs: 400 });
  t.after(() => server.close());
  const read = async () => {
    await server.look();
    for (let i = 0; i < 2; i++) await server.readLog();
    await server.readPlayers();
  };
  await read();
  const { socketPath } = await serve(t, server);
  return {
    docker, game, write, read, server,
    /** Lo que le llegó al server desde la última vez que se preguntó. */
    typed: () => {
      const lines = docker.input.split("\n").filter(Boolean);
      docker.input = "";
      return lines;
    },
    ask: (action: string, params?: object) => ask(socketPath, action, params),
    done: async (action: string, params: object = {}) => {
      const reply = await ask(socketPath, action, params);
      assert.equal(reply.ok, true, JSON.stringify(reply));
    },
    refused: async (action: string, params: object = {}) => {
      const reply = await ask(socketPath, action, params);
      assert.equal(reply.ok, false, `${action} no se rechazó`);
      return reply.error.message as string;
    },
    player: async (name: string) => (await ask(socketPath, "players.list")).data.find((player: Player) => player.name === name) as Player | undefined,
    whitelist: async () => (await ask(socketPath, "whitelist.get")).data as Whitelist,
    activity: async () => (await ask(socketPath, "activity.list", { commands: true })).data.filter(({ by }: { by?: string }) => by).map(({ id: _, at: __, ...item }: any) => item),
  };
}

test("echar saca al jugador con el motivo tal cual, y puede volver", async (t) => {
  const { game, read, typed, done, player, activity } = await play(t);
  game.join("MateAmargo");
  await read();
  const reason = `Basta: "ñandú"; /op MateAmargo & $(stop) \\ {}`;
  await done("players.kick", { name: "MateAmargo", reason });
  assert.deepEqual(typed(), [`minecraft:kick MateAmargo ${reason}`]);
  assert.equal((await player("MateAmargo"))!.status, "offline");
  assert.deepEqual(await activity(), [{ kind: "kick", player: "MateAmargo", by: "MateAmargo" }]);
  game.join("MateAmargo");
  await read();
  assert.equal((await player("MateAmargo"))!.status, "online");
});

test("si no se ve que haya salido, dice que no lo pudo confirmar y queda anotado solo lo que se mandó", async (t) => {
  const { game, read, typed, refused, activity } = await play(t);
  game.join("MateAmargo");
  await read();
  game.obeys = false;
  assert.equal(await refused("players.kick", { name: "MateAmargo" }), "No se pudo confirmar que MateAmargo haya salido. Fijate en la consola qué contestó el server.");
  assert.deepEqual(typed(), ["minecraft:kick MateAmargo"]);
  // Puede haber salido después: así se sabe quién fue.
  assert.deepEqual(await activity(), [{ kind: "command", command: "minecraft:kick MateAmargo", by: "MateAmargo" }]);
});

test("a quien no está o nunca jugó no se lo echa, y al server no le llega nada", async (t) => {
  const { typed, refused } = await play(t);
  assert.equal(await refused("players.kick", { name: "Lunita22" }), "Lunita22 no está conectado.");
  assert.equal(await refused("players.kick", { name: "Nadie" }), "Nadie nunca jugó en este server.");
  assert.deepEqual(typed(), []);
});

test("banear el nombre lo saca, y sacar el ban lo libera", async (t) => {
  const { game, read, typed, done, refused, player, activity } = await play(t);
  game.join("MateAmargo");
  await read();
  await done("players.ban", { name: "MateAmargo", reason: "Rompió la granja" });
  assert.deepEqual(typed(), ["minecraft:ban MateAmargo Rompió la granja"]);
  await read();
  assert.equal((await player("MateAmargo"))!.status, "banned");
  assert.equal(await refused("players.ban", { name: "MateAmargo" }), "MateAmargo ya estaba baneado, solo por el nombre. No se cambió nada.");

  await done("players.unban", { name: "MateAmargo" });
  assert.deepEqual(typed(), ["minecraft:pardon MateAmargo"]);
  assert.equal((await player("MateAmargo"))!.status, "offline");
  assert.equal(await refused("players.unban", { name: "MateAmargo" }), "MateAmargo no está baneado.");
  assert.deepEqual(await activity(), [{ kind: "ban", player: "MateAmargo", by: "MateAmargo" }, { kind: "unban", player: "MateAmargo", by: "MateAmargo" }]);
});

test("si el ban no aparece en la lista del server, o no se va, dice que no lo pudo confirmar", async (t) => {
  const { game, refused, activity } = await play(t);
  game.obeys = false;
  assert.equal(await refused("players.ban", { name: "MateAmargo" }), "No se pudo confirmar que MateAmargo haya quedado baneado. Fijate en la consola qué contestó el server.");
  assert.equal(await refused("players.unban", { name: "RompeTodo99" }), "No se pudo confirmar que a RompeTodo99 se le haya sacado el ban. Fijate en la consola qué contestó el server.");
  assert.deepEqual((await activity()).map(({ command }: { command: string }) => command), ["minecraft:ban MateAmargo", "minecraft:pardon RompeTodo99", "minecraft:pardon-ip (IP oculta)"]);
});

test("si no se pudo confirmar un ban con su IP, quedan anotados los dos comandos, sin decir la IP", async (t) => {
  const { game, read, refused, activity } = await play(t);
  game.join("MateAmargo");
  await read();
  game.obeys = false;
  await refused("players.ban", { name: "MateAmargo", withIp: true, reason: "chau" });
  const commands = (await activity()).map(({ command }: { command: string }) => command);
  assert.equal(commands.length, 2);
  assert.equal(commands[0], "minecraft:ban MateAmargo chau");
  assert.match(commands[1], /^minecraft:ban-ip \(IP oculta\) /);
});

test("dos cuentas que banean a la misma persona a la vez la banean una sola vez", async (t) => {
  const { typed, ask } = await play(t);
  const replies = await Promise.all([1, 2].map(() => ask("players.ban", { name: "MateAmargo" })));
  assert.deepEqual(replies.map(({ ok }) => ok).sort(), [false, true]);
  assert.deepEqual(typed(), ["minecraft:ban MateAmargo"]);
});

test("banear también la IP usa la de su última entrada, y sacar el ban libera solo las que son suyas", async (t) => {
  const { game, read, typed, done, player, activity } = await play(t);
  game.join("MateAmargo", "203.0.113.99");
  game.leave("MateAmargo", "Disconnected");
  game.join("MateAmargo", "203.0.113.7");
  await read();
  await done("players.ban", { name: "MateAmargo", withIp: true, reason: "Rompió la granja" });
  assert.deepEqual(typed(), ["minecraft:ban MateAmargo Rompió la granja", "minecraft:ban-ip 203.0.113.7 MateAmargo: Rompió la granja"]);
  await read();
  const { status, ipBan } = (await player("MateAmargo"))!;
  assert.deepEqual([status, ipBan], ["banned", "own"]);
  await done("players.unban", { name: "MateAmargo" });
  assert.deepEqual(typed(), ["minecraft:pardon MateAmargo", "minecraft:pardon-ip 203.0.113.7"]);
  assert.equal((await player("MateAmargo"))!.ipBan, null);
  const by = { player: "MateAmargo", by: "MateAmargo" };
  assert.deepEqual(await activity(), [{ kind: "ban", withIp: true, ...by }, { kind: "unban", ...by }]);
});

test("si se pudo con el nombre pero no con la IP, lo dice, y queda anotado lo que se hizo", async (t) => {
  const { game, read, refused, player, activity } = await play(t);
  game.join("MateAmargo");
  await read();
  game.replaced = ["minecraft:ban-ip", "minecraft:pardon-ip"];
  assert.equal(await refused("players.ban", { name: "MateAmargo", withIp: true }), "Se hizo solo una parte. No se pudo confirmar que su IP haya quedado baneada. Fijate en la consola qué contestó el server.");
  await read();
  assert.deepEqual([(await player("MateAmargo"))!.status, (await player("MateAmargo"))!.ipBan], ["banned", null]);
  assert.deepEqual(await activity(), [{ kind: "ban", player: "MateAmargo", by: "MateAmargo" }]);

  assert.equal(await refused("players.unban", { name: "RompeTodo99" }), "Se hizo solo una parte. No se pudo confirmar que su IP haya quedado libre. Fijate en la consola qué contestó el server.");
  assert.equal((await player("RompeTodo99"))!.ipBan, "own");
  assert.equal((await activity()).at(-1).kind, "unban");
  // Lo que queda es solo la IP: si tampoco se puede, queda solo que se lo pidió.
  assert.match(await refused("players.unban", { name: "RompeTodo99" }), /^No se pudo confirmar que su IP haya quedado libre/);
  assert.deepEqual((await activity()).slice(2).map(({ command }: { command: string }) => command), ["minecraft:pardon-ip (IP oculta)"]);
});

test("la IP que comparten todos, que es la de Docker, no se banea, y se explica por qué; el nombre sí", async (t) => {
  const { game, read, typed, done, refused, player, activity } = await play(t);
  for (const address of ["172.17.0.1", "172.17.255.9", "127.0.0.1", "0:0:0:0:0:0:0:1"]) {
    game.join("MateAmargo", address);
    await read();
    assert.equal((await player("MateAmargo"))!.ipProblem, "shared", address);
    assert.equal(await refused("players.ban", { name: "MateAmargo", withIp: true }), "El server ve a todos con la misma IP, la de Docker, y banearla los dejaría afuera. No se cambió nada: se puede banear solo el nombre.");
    game.leave("MateAmargo", "Disconnected");
  }
  assert.deepEqual(typed(), []);
  assert.deepEqual(await activity(), []);
  await done("players.ban", { name: "MateAmargo", withIp: false });
  assert.deepEqual(typed(), ["minecraft:ban MateAmargo"]);
});

test("si no se sabe cuál es la red de Docker, cualquier IP puede ser la que comparten todos", async (t) => {
  const { docker, game, read, player } = await play(t);
  docker.container = { ...docker.container!, NetworkSettings: { Networks: {}, Ports: {} } };
  game.join("MateAmargo", "203.0.113.7");
  await read();
  assert.equal((await player("MateAmargo"))!.ipProblem, "shared");
});

test("una IPv6 no se banea: el juego no la acepta", async (t) => {
  const { game, read, typed, refused, player } = await play(t);
  game.join("MateAmargo", "2001:db8:0:0:0:0:0:7");
  await read();
  assert.equal((await player("MateAmargo"))!.ipProblem, "ipv6");
  assert.equal(await refused("players.ban", { name: "MateAmargo", withIp: true }), "Su IP es IPv6, y Minecraft no deja banearla. No se cambió nada: se puede banear solo el nombre.");
  assert.deepEqual(typed(), []);
});

test("la IP de alguien que entra desde afuera de la red de Docker se puede banear", async (t) => {
  const { game, read, player } = await play(t);
  game.join("MateAmargo", "172.18.0.1");
  await read();
  assert.equal((await player("MateAmargo"))!.ipProblem, undefined);
});

test("la lista blanca se apaga, se prende y se edita, y queda anotado", async (t) => {
  const { typed, done, refused, whitelist, activity } = await play(t);
  await done("whitelist.disable");
  assert.equal(await refused("whitelist.disable"), "La lista blanca ya está apagada.");
  await done("whitelist.add", { name: "Nuevo_22" });
  assert.equal(await refused("whitelist.add", { name: "nuevo_22" }), "Nuevo_22 ya está en la lista blanca.");
  await done("whitelist.remove", { name: "mateamargo" });
  await done("whitelist.enable");
  assert.deepEqual(await whitelist(), { enabled: true, names: ["Lunita22", "Nuevo_22"] });
  assert.deepEqual(typed(), ["off", "add Nuevo_22", "remove MateAmargo", "on"].map((command) => `minecraft:whitelist ${command}`));
  assert.deepEqual((await activity()).map(({ kind }: { kind: string }) => kind), ["whitelist_off", "whitelist_add", "whitelist_remove", "whitelist_on"]);
});

test("a alguien que ya jugó se lo agrega a la lista blanca como lo escribe el juego: con otras mayúsculas no podría entrar", async (t) => {
  const { typed, done, whitelist } = await play(t);
  await done("whitelist.add", { name: "cactus_7" });
  assert.deepEqual(typed(), ["minecraft:whitelist add Cactus_7"]);
  assert.ok((await whitelist()).names.includes("Cactus_7"));
});

test("si la lista blanca no cambia, dice que no lo pudo confirmar", async (t) => {
  const { game, refused, activity } = await play(t);
  game.obeys = false;
  const console = "Fijate en la consola qué contestó el server.";
  assert.equal(await refused("whitelist.disable"), `No se pudo confirmar que la lista blanca haya quedado apagada. ${console}`);
  assert.equal(await refused("whitelist.add", { name: "Nuevo_22" }), `No se pudo confirmar que Nuevo_22 haya quedado en la lista blanca. ${console}`);
  assert.equal(await refused("whitelist.remove", { name: "MateAmargo" }), `No se pudo confirmar que MateAmargo haya salido de la lista blanca. ${console}`);
  assert.deepEqual((await activity()).map(({ kind }: { kind: string }) => kind), ["command", "command", "command"]);
});

test("si no se sabe cómo está la lista blanca, no se la toca: prenderla podría dejar a todos afuera", async (t) => {
  const { typed, refused } = await play(t, { "whitelist.json": "esto no es JSON" });
  for (const [action, params] of [["whitelist.enable"], ["whitelist.disable"], ["whitelist.add", { name: "Nuevo_22" }], ["whitelist.remove", { name: "MateAmargo" }]] as const) {
    assert.equal(await refused(action, params), "El agente no puede leer la lista blanca, así que no la cambia. En su registro dice por qué.", action);
  }
  assert.deepEqual(typed(), []);
});

test("tampoco se puede banear la IP que comparten todos escribiéndolo en la consola", async (t) => {
  const { game, read, typed, refused, done } = await play(t);
  game.join("MateAmargo", "172.17.0.1");
  game.join("Lunita22", "203.0.113.7");
  await read();
  for (const command of [
    "ban-ip 172.17.0.1", "/ban-ip 172.17.0.1 chau", "Minecraft:BAN-IP 172.17.0.1", "ban-ip MateAmargo", "ban-ip mateamargo chau", "banip MateAmargo", "essentials:banip 172.17.0.1",
    "execute as Lunita22 run ban-ip MateAmargo", "return run ban-ip 172.17.0.1", "execute run execute run ban-ip 127.0.0.1",
    "sudo Lunita22 ban-ip 172.17.0.1", "essentials:sudo Lunita22 /ban-ip MateAmargo", "execute run sudo -f Lunita22 minecraft:ban-ip MateAmargo",
  ]) {
    assert.equal(await refused("console.send", { command }), "Esa es la IP de Docker, con la que el server ve a todos: banearla los dejaría afuera.", command);
  }
  // Puede ser la que comparten todos: no se sabe.
  assert.equal(await refused("console.send", { command: "ban-ip Cactus_7" }), "No se sabe con qué IP entró Cactus_7, y puede ser la que comparten todos. Baneá solo el nombre.");
  assert.deepEqual(typed(), []);
  const allowed = ["ban-ip 203.0.113.7", "ban-ip Lunita22", "pardon-ip 172.17.0.1", "unbanip MateAmargo", "say ban-ip 172.17.0.1", "ban MateAmargo", "sudo Lunita22 list"];
  for (const command of allowed) await done("console.send", { command });
  assert.deepEqual(typed(), allowed);
});

test("si el server tarda en hacer caso, se espera a verlo", async (t) => {
  const { game, read, done, player } = await play(t);
  game.join("MateAmargo");
  await read();
  game.lateMs = 200;
  await done("players.ban", { name: "MateAmargo", withIp: true });
  assert.equal((await player("MateAmargo"))!.ipBan, "own");
});

test("un pedido que tuvo que esperar a otro no se manda si ya no queda tiempo para ver qué pasó", async (t) => {
  const { game, typed, ask } = await play(t);
  game.replaced = ["minecraft:ban"];
  const [first, second] = await Promise.all([ask("players.ban", { name: "MateAmargo" }), ask("whitelist.disable")]);
  assert.match(first.error.message, /^No se pudo confirmar/);
  assert.equal(second.error.message, "El server está tardando demasiado: no se le pidió nada. Probá de nuevo en un momento.");
  assert.deepEqual(typed(), ["minecraft:ban MateAmargo"]);
});

test("si lo banearon con otras mayúsculas, sacar el ban saca ese", async (t) => {
  const ban = { created: "2026-01-29 18:30:00 +0000", source: "Server", expires: "forever", reason: "x" };
  const { typed, done, player } = await play(t, { "banned-players.json": JSON.stringify([{ ...ban, uuid: "otro id", name: "mateamargo" }]) });
  const { name } = (await player("MateAmargo")) ?? (await player("mateamargo"))!;
  await done("players.unban", { name });
  assert.deepEqual(typed(), ["minecraft:pardon mateamargo"]);
});
