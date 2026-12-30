import assert from "node:assert/strict";
import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { container, startFakeDocker } from "../test/fake-docker.ts";
import { copySampleServer } from "../test/sample-server.ts";
import { ServerContainer } from "./container.ts";
import type { GameStatus } from "./game-status.ts";
import { LogFile } from "./log-file.ts";
import { ManagedServer } from "./managed-server.ts";
import type { Player } from "./minecraft-server.ts";
import { PlayerFiles } from "./player-files.ts";

const S = 1000;
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] };

/** Un server en un Docker de mentira, con una copia de la carpeta inventada. Hace caso a los comandos como el verdadero: cambia sus archivos y su registro. */
async function play(t: TestContext) {
  const docker = await startFakeDocker(t);
  docker.container = container("prendido", { startedAt: Date.now() - 60 * S });
  const { dir, write } = copySampleServer();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = (...messages: string[]) => {
    for (const message of messages) appendFileSync(join(dir, "latest.log"), `[${new Date().toTimeString().slice(0, 8)}] [Server thread/INFO]: ${message}\n`);
  };
  const online = new Set<string>();
  const game = {
    /** Si le hace caso a los comandos. Otro plugin los puede reemplazar. */
    obeys: true,
    join: (name: string, address = "203.0.113.7") => {
      online.add(name);
      log(`${name}[/${address}:53214] logged in with entity id 214 at ([world]12.5, 71.0, -340.2)`, `${name} joined the game`);
    },
    leave: (name: string, why: string) => {
      if (online.delete(name)) log(`${name} lost connection: ${why}`, `${name} left the game`);
    },
  };
  const commands: Record<string, (name: string, rest: string) => void> = {
    "minecraft:kick": (name, reason) => game.leave(name, reason || "Kicked by an operator"),
  };
  docker.onLine = (line) => {
    const [, command, name = "", rest = ""] = /^(\S+) ?(\S*) ?(.*)$/.exec(line)!;
    if (game.obeys && commands[command!]) commands[command!]!(name, rest);
    else log("Unknown or incomplete command. See below for error");
  };
  const own = new ServerContainer({ socketPath: docker.socketPath, name: "server-de-prueba" });
  const server = new ManagedServer({
    service: () => own.look(),
    askGame: async () => ({ ...GAME, playersOnline: online.size }),
    silentAs: "docker_silent",
    log: new LogFile(join(dir, "latest.log")),
    playerFiles: new PlayerFiles(dir),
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
    activity: async () => (await ask(socketPath, "activity.list")).data.filter(({ by }: { by?: string }) => by).map(({ id: _, at: __, ...item }: any) => item),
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

test("si no se ve que haya salido, dice que no lo pudo confirmar y no queda anotado", async (t) => {
  const { game, read, typed, refused, activity } = await play(t);
  game.join("MateAmargo");
  await read();
  game.obeys = false;
  assert.equal(await refused("players.kick", { name: "MateAmargo" }), "No se pudo confirmar que MateAmargo haya salido. Fijate en la consola qué contestó el server.");
  assert.deepEqual(typed(), ["minecraft:kick MateAmargo"]);
  assert.deepEqual(await activity(), []);
});

test("a quien no está o nunca jugó no se lo echa, y al server no le llega nada", async (t) => {
  const { typed, refused } = await play(t);
  assert.equal(await refused("players.kick", { name: "Lunita22" }), "Lunita22 no está conectado.");
  assert.equal(await refused("players.kick", { name: "Nadie" }), "Nadie nunca jugó en este server.");
  assert.deepEqual(typed(), []);
});
