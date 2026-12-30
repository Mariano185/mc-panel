import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { container, startFakeDocker } from "../test/fake-docker.ts";
import { ServerContainer } from "./container.ts";
import type { GameStatus } from "./game-status.ts";
import { ManagedServer } from "./managed-server.ts";

const S = 1000;
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] };

/** Maneja un server que corre en un Docker de mentira. */
async function manage(t: TestContext, { timeoutMs = 5000 } = {}) {
  const docker = await startFakeDocker(t);
  docker.container = container("prendido", { startedAt: Date.now() - 60 * S });
  const world = { game: GAME as GameStatus | null, late: 0 };
  const own = new ServerContainer({ socketPath: docker.socketPath, name: "server-de-prueba", timeoutMs });
  const server = new ManagedServer({ service: () => own.look(), askGame: async () => world.game, silentAs: "docker_silent", now: () => Date.now() + world.late }, own);
  await server.look();
  const { socketPath } = await serve(t, server);
  return {
    docker, server, world,
    send: (command: string, account?: string) => ask(socketPath, "console.send", { command }, account),
    activity: async () => (await ask(socketPath, "activity.list", { commands: true })).data as { kind: string; by?: string; command?: string }[],
    ask: (action: string, params?: object) => ask(socketPath, action, params),
  };
}

test("un comando llega idéntico a la entrada del server, y queda anotado con la cuenta", async (t) => {
  const { docker, send, activity, ask } = await manage(t);
  assert.equal((await ask("server.status")).data.readOnly, false);
  const text = "say ~`!@#$%^&*()_-+={[}]|\\:;\"'<,>.?/ ñandú ¿qué? 🎉";
  assert.equal((await send(text, "TintaRoja")).ok, true);
  assert.equal(docker.input, `${text}\n`);
  const [{ kind, by, command }] = (await activity()) as [{ kind: string; by?: string; command?: string }];
  assert.deepEqual([kind, by, command], ["command", "TintaRoja", text]);
});

test("dos comandos mandados a la vez llegan enteros, uno después del otro", async (t) => {
  const { docker, send } = await manage(t);
  docker.inputDelayMs = 20;
  const commands = Array.from({ length: 8 }, (_, i) => `say ${String(i).repeat(200)}`);
  const replies = await Promise.all(commands.map((command) => send(command)));
  assert.deepEqual(replies.filter(({ ok }) => !ok), []);
  assert.deepEqual(docker.input.split("\n").filter(Boolean).sort(), commands);
});

test("lo que todavía no se puede hacer bien se rechaza con una explicación, sin mandarle nada al server", async (t) => {
  const { docker, send, ask, activity } = await manage(t);
  for (const command of ["stop", "/STOP", "minecraft:restart"]) {
    const { ok, error } = await send(command);
    assert.deepEqual([ok, error.code], [false, "invalid_state"], command);
    assert.match(error.message, /todavía no se puede (apagar|reiniciar)/);
  }
  const player = { name: "Lunita22" };
  for (const [action, params] of [
    ["server.start"], ["server.stop"], ["server.restart"], ["players.kick", player], ["players.ban", player], ["players.unban", player],
    ["whitelist.enable"], ["whitelist.disable"], ["whitelist.add", player], ["whitelist.remove", player],
  ] as const) {
    assert.match((await ask(action, params)).error.message, /todavía no se puede/, action);
  }
  assert.equal(docker.input, "");
  assert.deepEqual(await activity(), []);
});

test("con el server apagado el comando se rechaza, y no queda esperando a que prenda", async (t) => {
  const { docker, server, world, send, activity } = await manage(t);
  // Se apagó recién: el agente todavía no lo vio.
  docker.container = container("apagado pedido");
  assert.match((await send("say tarde")).error.message, /apagado/);
  world.game = null;
  await server.look();
  assert.match((await send("say más tarde")).error.message, /apagado/);
  docker.container = container("prendido", { Status: "paused", Paused: true });
  assert.match((await send("say en pausa")).error.message, /apagado/);
  docker.container = container("esperando para volver");
  assert.match((await send("say todavía no")).error.message, /apagado|prendiendo/);
  docker.container = null;
  assert.match((await send("say nadie")).error.message, /apagado|prendiendo/);
  assert.deepEqual([docker.input, docker.waitingInput], ["", ""]);
  assert.deepEqual((await activity()).filter(({ kind }) => kind === "command"), []);
});

test("si Docker no contesta el error lo dice enseguida, también para los que esperaban su turno", async (t) => {
  const { docker, world, send } = await manage(t, { timeoutMs: 300 });
  docker.inputDelayMs = 5000;
  const started = Date.now();
  const replies = await Promise.all(["say uno", "say dos", "say tres"].map((command) => send(command)));
  assert.ok(Date.now() - started < 900, `tardó ${Date.now() - started} ms`);
  // El primero ya estaba escrito. A los otros se les vence el tiempo esperando, o apenas les toca.
  assert.match(replies[0].error.message, /No se sabe si el server lo recibió/);
  for (const { error } of replies.slice(1)) assert.match(error.message, /no se mandó|No se sabe/);

  await docker.close();
  assert.match((await send("say hola")).error.message, /Docker no contesta.*no se mandó/);
  // También cuando ya hace rato que no contesta.
  world.late = 60 * S;
  assert.match((await send("say hola")).error.message, /Docker no contesta.*no se mandó/);
  world.late = 0;
  await docker.open();
  docker.inputDelayMs = 0;
  assert.equal((await send("say volvió")).ok, true);
});

test("si el server o Docker se cortan justo al mandarlo, no se da por mandado", async (t) => {
  const { docker, send, activity } = await manage(t);
  const cuts = {
    "se apagó": () => void (docker.container = container("apagado pedido")),
    "se cayó y volvió": () => void (docker.container = container("prendido", { startedAt: Date.now() })),
    "Docker se cortó": () => void docker.close(),
  };
  for (const [what, cut] of Object.entries(cuts)) {
    docker.container = container("prendido", { startedAt: Date.now() - 60 * S });
    docker.onInput = cut;
    assert.match((await send("say hola")).error?.message, /No se sabe si el server lo recibió/, what);
  }
  assert.deepEqual(await activity(), []);
});

test("si el contenedor no deja escribirle, el comando falla y lo dice", async (t) => {
  const { docker, send } = await manage(t);
  for (const Config of [{ OpenStdin: false, StdinOnce: false }, { OpenStdin: true, StdinOnce: true }]) {
    docker.container = { ...container("prendido", { startedAt: Date.now() - 60 * S })!, Config };
    assert.match((await send("say hola")).error?.message, /no deja escribirle/);
  }
  assert.equal(docker.input, "");
});
