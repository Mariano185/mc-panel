import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { container, startFakeDocker } from "../test/fake-docker.ts";
import { ServerContainer } from "./container.ts";
import type { GameStatus } from "./game-status.ts";
import { ManagedServer } from "./managed-server.ts";
import { ShutdownOrderFile } from "./shutdown-order.ts";

const S = 1000;
/** Lo que se espera después de avisar, para que las pruebas no tarden 10 segundos. */
const NOTICE = 300;
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] };

/** Maneja un server que corre en un Docker de mentira. */
async function manage(t: TestContext, { timeoutMs = 5000 } = {}) {
  const docker = await startFakeDocker(t);
  docker.container = container("prendido", { startedAt: Date.now() - 60 * S });
  const world = { game: GAME as GameStatus | null, late: 0, answerMs: 0, log: [] as string[] };
  const own = new ServerContainer({ socketPath: docker.socketPath, name: "server-de-prueba", timeoutMs });
  const order = join(await mkdtemp(join(tmpdir(), "mc-panel-")), "shutdown.json");
  t.after(() => rm(dirname(order), { recursive: true, force: true }));
  const managed = () => new ManagedServer({ log: { read: async () => ({ lines: world.log.splice(0), writtenAt: Date.now() }) }, service: () => own.look(), askGame: async () => {
    if (world.answerMs) await new Promise((resolve) => setTimeout(resolve, world.answerMs));
    return world.game;
  }, silentAs: "docker_silent", now: () => Date.now() + world.late }, own, { options: async () => ({ dir: "/no-existe", port: 25999, rconPort: null, memory: "1G" }), noticeMs: NOTICE, orderFile: new ShutdownOrderFile(order) });
  const server = managed();
  await server.look();
  const { socketPath } = await serve(t, server);
  return {
    docker, server, world,
    /** Se corta el agente, y arranca otro. */
    restartAgent: () => {
      server.close();
      const next = managed();
      t.after(() => next.close());
      return next;
    },
    send: (command: string, account?: string) => ask(socketPath, "console.send", { command }, account),
    activity: async () => (await ask(socketPath, "activity.list", { commands: true })).data as { kind: string; by?: string; command?: string }[],
    ask: (action: string, params?: object) => ask(socketPath, action, params),
    /** Lo que le pidieron a Docker que cambie. */
    changes: () => docker.requests.filter((request) => /^POST .*(start|stop|restart|create)$/.test(request)).map((request) => request.split("/").at(-1)),
    /** El agente mira cada tanto, hasta que esté así. */
    until: async (state: string) => {
      for (let i = 0; i < 200; i++) {
        await server.look();
        const status = await server.status();
        if (status.state === state) return status;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.fail(`Nunca llegó a ${state}: ${JSON.stringify(await server.status())}`);
    },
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
  const { docker, ask, activity } = await manage(t);
  const player = { name: "Lunita22" };
  for (const [action, params] of [
    ["players.kick", player], ["players.ban", player], ["players.unban", player],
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
  for (const { error } of replies.slice(1)) assert.match(error.message, /no se hizo nada|No se sabe/);

  await docker.close();
  assert.match((await send("say hola")).error.message, /Docker no contesta.*no se hizo nada/);
  // También cuando ya hace rato que no contesta.
  world.late = 60 * S;
  assert.match((await send("say hola")).error.message, /Docker no contesta.*no se hizo nada/);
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

test("Prender lo prende, contesta enseguida y queda anotado con la cuenta", async (t) => {
  const { docker, world, ask, until, activity, changes } = await manage(t);
  assert.match((await ask("server.start")).error.message, /ya está prendido/);
  docker.container = container("apagado pedido");
  world.game = null;
  assert.equal((await ask("server.start")).ok, true);
  assert.equal((await ask("server.status")).data.state, "starting");
  assert.match((await ask("server.start")).error.message, /está prendiendo/);
  world.game = GAME;
  await until("running");
  assert.deepEqual(changes(), ["start"]);
  assert.deepEqual((await activity()).map(({ kind, by }) => [kind, by]), [["stopped", undefined], ["start", "MateAmargo"], ["started", undefined]]);
});

test("dos pedidos de prender a la vez hacen una sola cosa", async (t) => {
  const { docker, world, ask, changes } = await manage(t);
  docker.container = container("apagado pedido");
  world.game = null;
  const replies = await Promise.all([ask("server.start"), ask("server.start")]);
  assert.deepEqual(replies.map(({ ok }) => ok).sort(), [false, true]);
  assert.deepEqual(changes(), ["start"]);
});

test("si Docker no lo puede prender queda con problemas, y se puede probar de nuevo", async (t) => {
  const { docker, world, ask, until } = await manage(t);
  docker.container = container("apagado pedido");
  docker.startProblem = "driver failed: port is already allocated";
  world.game = null;
  t.mock.method(console, "error", () => {});
  assert.equal((await ask("server.start")).ok, true);
  assert.equal((await until("problem")).problem, "start_failed");
  // Si lo prenden por otro lado y después se apaga, no queda como que no arrancó.
  docker.container = container("prendido", { startedAt: Date.now() });
  await until("starting");
  docker.container = container("apagado pedido");
  await until("stopped");
  docker.startProblem = null;
  assert.equal((await ask("server.start")).ok, true);
  await until("starting");
});

test("si no existe lo crea antes de prenderlo, y si no puede queda con problemas", async (t) => {
  const { docker, world, ask, until, changes } = await manage(t);
  docker.container = null;
  docker.images = false;
  docker.pullProblem = "no such host";
  world.game = null;
  t.mock.method(console, "error", () => {});
  assert.equal((await ask("server.start")).ok, true);
  assert.equal((await until("problem")).problem, "start_failed");
  assert.deepEqual(docker.created, []);
  docker.pullProblem = null;
  assert.equal((await ask("server.start")).ok, true);
  world.game = GAME;
  await until("running");
  assert.equal(docker.created.length, 1);
  assert.deepEqual(changes().slice(-2), ["create", "start"]);
});

test("Apagar espera a que guarde, y queda apagado y anotado", async (t) => {
  const { docker, world, ask, until, activity, changes } = await manage(t);
  docker.stopsAtOnce = false;
  assert.equal((await ask("server.stop")).ok, true);
  const status = (await ask("server.status")).data;
  assert.deepEqual([status.state, status.shutdown], ["stopping", null]);
  assert.match((await ask("server.stop")).error.message, /guardando el mundo/);
  assert.match((await ask("server.restart")).error.message, /guardando el mundo/);
  world.game = null;
  docker.finishStop();
  await until("stopped");
  assert.deepEqual(changes(), ["stop"]);
  assert.deepEqual((await activity()).map(({ kind, by }) => [kind, by]), [["stop", "MateAmargo"], ["stopped", undefined]]);
});

test("Reiniciar lo apaga y lo vuelve a prender, y no es una caída", async (t) => {
  const { docker, world, ask, until, activity, changes } = await manage(t);
  docker.stopsAtOnce = false;
  assert.equal((await ask("server.restart")).ok, true);
  await until("stopping");
  world.game = null;
  docker.finishStop();
  await until("starting");
  world.game = GAME;
  assert.equal((await until("running")).crashedAt, null);
  assert.deepEqual(changes(), ["restart"]);
  assert.deepEqual((await activity()).map(({ kind }) => kind), ["restart", "stopped", "started"]);
});

test("un apagado que no termina queda con problemas, y nadie lo corta", async (t) => {
  const { docker, world, ask, until, changes } = await manage(t);
  docker.stopsAtOnce = false;
  await ask("server.stop");
  await until("stopping");
  world.late = 4 * 60 * S;
  assert.equal((await until("problem")).problem, "stop_stuck");
  // Se puede volver a pedir, y tampoco lo corta.
  assert.equal((await ask("server.stop")).ok, true);
  assert.deepEqual(changes(), ["stop", "stop"]);
  docker.finishStop();
  world.game = null;
  await until("stopped");
});

test("stop y restart escritos en la consola pasan por Apagar y Reiniciar", async (t) => {
  for (const [command, change] of [["/STOP", "stop"], ["minecraft:stop", "stop"], ["restart", "restart"]] as const) {
    const { docker, send, changes, activity } = await manage(t);
    assert.equal((await send(command)).ok, true);
    assert.deepEqual([changes(), docker.input], [[change], ""]);
    assert.ok((await activity()).some(({ kind, by }) => kind === change && by === "MateAmargo"));
  }
});

test("con gente jugando avisa en el chat y espera antes de apagar", async (t) => {
  const { docker, world, ask, until, changes, server } = await manage(t);
  world.game = { ...GAME, playersOnline: 1 };
  const states: unknown[] = [];
  server.subscribe((event) => event.type === "status" && states.push([event.status.state, event.status.shutdown?.restart ?? null]));
  const asked = Date.now();
  assert.equal((await ask("server.restart")).ok, true);
  const { shutdown, state } = (await ask("server.status")).data;
  assert.deepEqual([state, shutdown.restart, shutdown.announced], ["running", true, true]);
  assert.ok(shutdown.at >= asked + NOTICE && shutdown.at <= Date.now() + NOTICE);
  // Mientras espera, no se puede pedir otra cosa.
  for (const action of ["server.stop", "server.restart"]) assert.match((await ask(action)).error.message, /ya está por reiniciarse/);
  assert.match((await ask("server.start")).error.message, /ya está prendido/);
  assert.deepEqual(changes(), []);
  world.game = null;
  await until("starting");
  assert.ok(Date.now() >= shutdown.at);
  assert.equal(docker.input, "say El server se reinicia en 10 segundos.\n");
  assert.deepEqual(changes(), ["restart"]);
  assert.equal((await ask("server.status")).data.shutdown, null);
  assert.deepEqual(states.slice(0, 2), [["running", null], ["running", true]]);
});

test("si no se puede avisar en el chat se apaga igual, y el estado lo dice", async (t) => {
  const { docker, world, ask, until, changes } = await manage(t);
  world.game = { ...GAME, playersOnline: 2 };
  docker.onInput = () => void (docker.container = container("prendido", { startedAt: Date.now() - 60 * S, Status: "paused" }));
  assert.equal((await ask("server.stop")).ok, true);
  for (let i = 0; i < 100 && (await ask("server.status")).data.shutdown?.announced; i++) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.equal((await ask("server.status")).data.shutdown.announced, false);
  world.game = null;
  await until("stopped");
  assert.deepEqual(changes(), ["stop"]);
});

/** Espera a que pase algo, mientras el agente mira cada tanto. */
async function eventually(server: ManagedServer, done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) {
    await server.look().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(done(), "nunca pasó");
}

test("reiniciar el agente mientras espera a los que juegan no pierde el apagado", async (t) => {
  for (const action of ["server.stop", "server.restart"]) {
    const { docker, world, ask, changes, restartAgent } = await manage(t);
    world.game = { ...GAME, playersOnline: 1 };
    assert.equal((await ask(action)).ok, true);
    const next = restartAgent();
    await next.look();
    assert.equal((await next.status()).shutdown?.restart, action === "server.restart");
    await eventually(next, () => changes().length > 0);
    // Una vez hecho, no se repite.
    await next.look();
    await next.look();
    const last = restartAgent();
    await last.look();
    assert.deepEqual(changes(), [action.split(".")[1]]);
    assert.equal(docker.input.split("\n").filter(Boolean).length, 2, "avisa de nuevo, porque vuelve a esperar");
  }
});

test("reiniciar el agente mientras guarda no pierde el apagado ni lo repite", async (t) => {
  const { docker, world, ask, changes, restartAgent } = await manage(t);
  docker.stopsAtOnce = false;
  assert.equal((await ask("server.stop")).ok, true);
  const next = restartAgent();
  await next.look();
  assert.equal((await next.status()).state, "stopping");
  world.game = null;
  docker.finishStop();
  await eventually(next, () => "ExitCode" in docker.container!.State && docker.container!.State.ExitCode === 143);
  await next.look();
  assert.equal((await next.status()).state, "stopped");
  // Si después lo prenden por otro lado, aquel pedido ya se hizo.
  docker.container = container("prendido", { startedAt: Date.now() + 5 });
  await restartAgent().look();
  assert.deepEqual(changes(), ["stop"]);
});

test("si Docker se corta justo cuando hay que apagarlo, se apaga cuando vuelve", async (t) => {
  const { docker, world, server, ask, changes } = await manage(t);
  t.mock.method(console, "error", () => {});
  world.game = { ...GAME, playersOnline: 1 };
  assert.equal((await ask("server.stop")).ok, true);
  await docker.close();
  await new Promise((resolve) => setTimeout(resolve, NOTICE + 50));
  assert.deepEqual(changes(), []);
  await docker.open();
  await eventually(server, () => changes().length > 0);
  assert.deepEqual(changes(), ["stop"]);
});

test("si no logra arrancar deja de intentar y lo dice, y se puede probar de nuevo", async (t) => {
  const { docker, world, server, ask, until, activity, changes } = await manage(t);
  world.game = null;
  // Venía andando, con varias caídas a lo largo de los días.
  const attempt = (restarts: number) => {
    const at = Date.now();
    docker.container = container("esperando para volver", { startedAt: at - 10, finishedAt: at }, restarts);
    return server.look();
  };
  world.game = GAME;
  docker.container = container("prendido", { startedAt: Date.now() - 60 * S }, 40);
  await server.look();
  world.game = null;
  for (const restarts of [41, 43, 45]) await attempt(restarts);
  assert.deepEqual([(await server.status()).state, changes()], ["starting", []]);
  docker.stopsAtOnce = false;
  await attempt(46);
  const { state, problem } = await until("problem");
  assert.deepEqual([state, problem, changes()], ["problem", "start_failed", ["stop"]]);
  await server.look();
  assert.deepEqual((await activity()).map(({ kind }) => kind), ["crashed", "started", "crashed", "start_failed"]);
  // Aunque Docker todavía lo esté parando.
  assert.equal((await ask("server.start")).ok, true);
  assert.equal((await ask("server.status")).data.state, "starting");
  assert.deepEqual(changes(), ["stop"]);
  docker.finishStop();
  await eventually(server, () => changes().length === 2);
  assert.deepEqual(changes(), ["stop", "start"]);
  await until("starting");
});

test("un server que se cae de vez en cuando sigue volviendo solo", async (t) => {
  const { docker, world, server, until, changes } = await manage(t);
  for (let restarts = 1; restarts <= 12; restarts++) {
    world.game = null;
    docker.container = container("prendido", { startedAt: Date.now() - 1000 + restarts }, restarts);
    await server.look();
    world.game = GAME;
    await until("running");
  }
  assert.deepEqual(changes(), []);
});

test("con el juego colgado, apagarlo contesta enseguida igual", async (t) => {
  const { docker, world, server, ask, changes } = await manage(t);
  Object.assign(world, { game: null, late: 60 * S });
  await server.look();
  assert.equal((await server.status()).problem, "not_responding");
  world.answerMs = 1000;
  void server.look();
  docker.stopsAtOnce = false;
  const started = Date.now();
  assert.equal((await ask("server.stop")).ok, true);
  assert.ok(Date.now() - started < 900, `tardó ${Date.now() - started} ms`);
  assert.deepEqual(changes(), ["stop"]);
  assert.match((await ask("server.stop")).error.message, /guardando el mundo/);
});

test("al prenderlo después de rendirse, los intentos de antes no cuentan", async (t) => {
  const { docker, world, server, ask, changes } = await manage(t);
  world.game = null;
  const failing = (restarts: number) => container("esperando para volver", { startedAt: Date.now() - 10, finishedAt: Date.now() }, restarts);
  docker.container = failing(1);
  await server.look();
  docker.container = failing(9);
  await server.look();
  await eventually(server, () => changes().length === 1);
  // Docker tarda en prenderlo, y mientras tanto sigue diciendo cuántas veces se había cortado.
  docker.container = container("apagado pedido", {}, 9);
  docker.startDelayMs = 200;
  assert.equal((await ask("server.start")).ok, true);
  for (let i = 0; i < 20; i++) await server.look();
  await eventually(server, () => changes().includes("start"));
  await server.look();
  assert.deepEqual(changes(), ["stop", "start"]);
});

test("un pedido nuevo no se suma a uno que quedó sin hacer", async (t) => {
  const { docker, world, ask, changes } = await manage(t);
  t.mock.method(console, "error", () => {});
  world.game = { ...GAME, playersOnline: 1 };
  assert.equal((await ask("server.restart")).ok, true);
  await docker.close();
  await new Promise((resolve) => setTimeout(resolve, NOTICE + 50));
  await docker.open();
  assert.match((await ask("server.restart")).error?.message, /ya está por reiniciarse/);
  await new Promise((resolve) => setTimeout(resolve, 2 * NOTICE));
  assert.deepEqual(changes(), ["restart"]);
});

test("dos cuentas que piden apagar y reiniciar a la vez hacen una sola cosa", async (t) => {
  const { docker, ask, send, changes, activity } = await manage(t);
  docker.stopsAtOnce = false;
  const replies = await Promise.all([ask("server.stop"), send("restart", "TintaRoja"), ask("server.stop")]);
  assert.equal(replies.filter(({ ok }) => ok).length, 1);
  assert.equal(changes().length, 1);
  assert.equal((await activity()).length, 1);
});

test("si un stop escrito en el juego no termina, desde el panel se lo puede apagar", async (t) => {
  const { docker, world, server, ask, until, changes } = await manage(t);
  world.log.push(`[${new Date().toTimeString().slice(0, 8)}] [Server thread/INFO]: [Cactus_7: Stopping the server]`);
  await server.readLog();
  world.game = null;
  await server.look();
  assert.match((await ask("server.stop")).error?.message, /guardando el mundo/);
  world.late = 4 * 60 * S;
  assert.equal((await until("problem")).problem, "stop_stuck");
  docker.stopsAtOnce = false;
  assert.equal((await ask("server.stop")).ok, true);
  assert.deepEqual(changes(), ["stop"]);
});

test("mientras baja la imagen de Java no se puede volver a pedir, por más que tarde", async (t) => {
  const { docker, world, ask, until } = await manage(t);
  Object.assign(docker, { container: null, images: false, pullDelayMs: 200 });
  world.game = null;
  assert.equal((await ask("server.start")).ok, true);
  world.late = 6 * 60 * S;
  assert.equal((await until("problem")).problem, "start_failed");
  assert.match((await ask("server.start")).error?.message, /todavía está prendiendo/);
  world.late = 0;
  world.game = GAME;
  await until("running");
  assert.equal(docker.requests.filter((request) => request === "POST /images/create").length, 1);
});

test("si Docker o la máquina se reinician mientras espera a los que juegan, se apaga igual", async (t) => {
  const { docker, world, ask, changes, restartAgent } = await manage(t);
  world.game = { ...GAME, playersOnline: 1 };
  assert.equal((await ask("server.stop")).ok, true);
  docker.container = container("prendido", { startedAt: Date.now() });
  const next = restartAgent();
  await eventually(next, () => changes().length > 0);
  assert.deepEqual(changes(), ["stop"]);
});

test("si se reinicia solo mientras espera a los que juegan, no se lo reinicia de nuevo", async (t) => {
  const { docker, world, ask, changes, restartAgent } = await manage(t);
  world.game = { ...GAME, playersOnline: 1 };
  assert.equal((await ask("server.restart")).ok, true);
  docker.container = container("prendido", { startedAt: Date.now() });
  const next = restartAgent();
  await next.look();
  await new Promise((resolve) => setTimeout(resolve, NOTICE + 50));
  await next.look();
  assert.deepEqual(changes(), []);
});

test("si un reinicio no termina y se pide apagarlo, queda apagado", async (t) => {
  const { docker, world, server, ask, until, changes } = await manage(t);
  docker.stopsAtOnce = false;
  assert.equal((await ask("server.restart")).ok, true);
  world.late = 4 * 60 * S;
  world.game = null;
  assert.equal((await until("problem")).problem, "stop_stuck");
  assert.equal((await ask("server.stop")).ok, true);
  // Docker termina las dos cosas: lo apaga, y también lo vuelve a prender.
  docker.finishStop();
  await eventually(server, () => changes().length === 3);
  docker.finishStop();
  await until("stopped");
  assert.deepEqual(changes(), ["restart", "stop", "stop"]);
});
