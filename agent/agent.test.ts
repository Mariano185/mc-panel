import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { actions } from "./actions.ts";
import { startAgent } from "./agent.ts";
import { ask, raw, serve, statusOf } from "../test/agent.ts";
import { kickEveryone } from "../test/panel.ts";
import { SimulatedServer } from "./simulated-server.ts";

const agentWith = (t: TestContext, server = new SimulatedServer({ seed: 1 })) => serve(t, server);

test("informa el estado del server", async (t) => {
  const { socketPath } = await agentWith(t);
  const reply = await ask(socketPath, "server.status");
  assert.equal(reply.ok, true);
  assert.equal(reply.id, 1);
  assert.equal(reply.data.state, "running");
  assert.equal(reply.data.maxPlayers, 20);
  assert.equal(reply.data.now - reply.data.since, (4 * 60 + 56) * 60_000);
});

test("rechaza lo que no está en la lista cerrada", async (t) => {
  const { socketPath } = await agentWith(t);
  for (const action of ["shell.run", "server.delete", "constructor", "__proto__", "toString"]) {
    const reply = await ask(socketPath, action);
    assert.equal(reply.ok, false, action);
    assert.equal(reply.error.code, "unknown_action", action);
  }
});

/** Las que solo miran. Una acción nueva que no esté acá tiene que declarar que cambia algo. */
const READS = ["server.status", "console.history", "players.list", "whitelist.get", "activity.list", "metrics.history"];

test("cada acción declara si mira o cambia", () => {
  for (const [name, { changes }] of Object.entries(actions)) assert.equal(changes, !READS.includes(name), name);
});

test("en solo lectura, todo lo que cambia algo contesta lo mismo y no hace nada", async (t) => {
  const { server, socketPath } = await agentWith(t, new SimulatedServer({ seed: 1, readOnly: true }));
  const picture = async () => JSON.stringify([await server.status(), await server.players(), await server.whitelist(), await server.consoleHistory(), await server.activity()]);
  const before = await picture();
  // Con parámetros buenos, malos y sin confirmar: el motivo es siempre el mismo.
  for (const params of [{}, { name: "ElZorro" }, { command: "stop", confirmed: true }, { command: "stop" }, { nada: 1 }]) {
    for (const action of Object.keys(actions).filter((name) => !READS.includes(name))) {
      const { ok, error } = await ask(socketPath, action, params);
      assert.deepEqual([ok, error], [false, { code: "read_only", message: "El agente está en solo lectura: puede mirar el server, pero no cambiar nada." }], action);
    }
  }
  assert.equal(await picture(), before);

  assert.equal((await statusOf(socketPath)).readOnly, true);
  for (const action of READS) assert.equal((await ask(socketPath, action, action === "metrics.history" ? { range: "1h" } : {})).ok, true, action);
});

test("rechaza pedidos mal formados sin caerse", async (t) => {
  const { socketPath } = await agentWith(t);
  for (const text of ["hola\n", "[]\n", "null\n", '{"action":"server.status"}\n', '{"id":1,"action":7}\n']) {
    const reply = await raw(socketPath, text);
    assert.equal(reply.error.code, "invalid_request", text);
  }
  assert.equal((await ask(socketPath, "server.status")).ok, true);
});

test("corta la conexión si un pedido es demasiado largo", async (t) => {
  const { socketPath } = await agentWith(t);
  const reply = await raw(socketPath, "x".repeat(20_000));
  assert.equal(reply.error.code, "invalid_request");
  assert.equal((await ask(socketPath, "server.status")).ok, true);
});

test("no acepta parámetros de más", async (t) => {
  const { socketPath } = await agentWith(t);
  const reply = await ask(socketPath, "server.status", { command: "rm" });
  assert.equal(reply.error.code, "invalid_params");
});

/** Deja pasar segundos en el server simulado. */
function wait(server: SimulatedServer, seconds: number) {
  for (let i = 0; i < seconds; i++) server.tick();
}

const stateOf = async (socketPath: string) => (await ask(socketPath, "server.status")).data.state;

/** Un agente con un server prendido en el que no juega nadie: apaga en el momento. */
async function emptyAgent(t: TestContext) {
  const agent = await agentWith(t);
  await kickEveryone(agent.server);
  return agent;
}

test("apaga guardando y vuelve a prender", async (t) => {
  const { server, socketPath } = await emptyAgent(t);
  assert.equal((await ask(socketPath, "server.stop")).ok, true);
  assert.equal(await stateOf(socketPath), "stopping");
  wait(server, 10);
  assert.equal(await stateOf(socketPath), "stopped");
  assert.equal((await ask(socketPath, "server.status")).data.playersOnline, 0);

  assert.equal((await ask(socketPath, "server.start")).ok, true);
  assert.equal(await stateOf(socketPath), "starting");
  wait(server, 10);
  assert.equal(await stateOf(socketPath), "running");
});

test("reinicia sin que haya que prenderlo a mano", async (t) => {
  const { server, socketPath } = await emptyAgent(t);
  assert.equal((await ask(socketPath, "server.restart")).ok, true);
  assert.equal(await stateOf(socketPath), "stopping");
  wait(server, 20);
  assert.equal(await stateOf(socketPath), "running");
});

test("no prende un server prendido ni apaga uno apagado", async (t) => {
  const { server, socketPath } = await emptyAgent(t);
  assert.equal((await ask(socketPath, "server.start")).error.code, "invalid_state");
  await ask(socketPath, "server.stop");
  assert.equal((await ask(socketPath, "server.stop")).error.code, "invalid_state");
  wait(server, 10);
  assert.equal((await ask(socketPath, "server.restart")).error.code, "invalid_state");
});

test("con gente jugando avisa en el chat, espera 10 segundos y recién ahí apaga", async (t) => {
  for (const [action, notice] of [["server.stop", /se apaga en 10 segundos/], ["server.restart", /se reinicia en 10 segundos/]] as const) {
    const { server, socketPath } = await agentWith(t);
    assert.equal((await ask(socketPath, action)).ok, true);
    const { state, shutdown, now } = await statusOf(socketPath);
    assert.equal(state, "running");
    assert.deepEqual(shutdown, { at: now + 10_000, restart: action === "server.restart" });
    assert.match((await consoleTexts(socketPath)).at(-1)!, notice);
    wait(server, 9);
    assert.equal(await stateOf(socketPath), "running");
    wait(server, 1);
    const stopping = await statusOf(socketPath);
    assert.deepEqual([stopping.state, stopping.shutdown], ["stopping", null]);
    wait(server, 9);
    assert.equal(await stateOf(socketPath), action === "server.restart" ? "running" : "stopped");
  }
});

test("durante la espera no se acepta otro pedido, y la hora no se corre", async (t) => {
  const { server, socketPath } = await agentWith(t);
  await ask(socketPath, "server.stop");
  const { shutdown } = await statusOf(socketPath);
  wait(server, 4);
  for (const action of ["server.stop", "server.restart", "server.start"]) {
    const { error } = await ask(socketPath, action);
    assert.deepEqual([error.code, error.message], ["invalid_state", "El server ya está por apagarse."], action);
  }
  const other = await agentWith(t);
  await ask(other.socketPath, "server.restart");
  assert.equal((await ask(other.socketPath, "server.stop")).error.message, "El server ya está por reiniciarse.");

  assert.deepEqual((await statusOf(socketPath)).shutdown, shutdown);
  wait(server, 6);
  assert.equal(await stateOf(socketPath), "stopping");
  assert.equal((await consoleTexts(socketPath)).filter((text) => /en 10 segundos/.test(text)).length, 1);
});

test("dos pedidos al mismo tiempo apagan una sola vez", async (t) => {
  for (const agent of [agentWith, emptyAgent]) {
    const { socketPath } = await agent(t);
    const replies = await Promise.all([ask(socketPath, "server.stop"), ask(socketPath, "server.stop")]);
    assert.deepEqual(replies.map(({ ok }) => ok).sort(), [false, true]);
  }
});

test("apagar desde la consola avisa y espera igual", async (t) => {
  for (const command of ["stop", "restart"]) {
    const { server, socketPath } = await agentWith(t);
    assert.equal((await ask(socketPath, "console.send", { command, confirmed: true })).ok, true);
    assert.equal((await statusOf(socketPath)).shutdown.restart, command === "restart");
    wait(server, 10);
    assert.equal(await stateOf(socketPath), "stopping");
  }
});

test("si se cae durante la espera, igual termina como se pidió", async (t) => {
  for (const [action, state] of [["server.stop", "stopped"], ["server.restart", "running"]] as const) {
    const { server, socketPath } = await agentWith(t);
    await ask(socketPath, action);
    wait(server, 3);
    server.crash();
    assert.equal((await statusOf(socketPath)).shutdown, null);
    wait(server, 20);
    assert.equal(await stateOf(socketPath), state);
    const kinds = (await ask(socketPath, "activity.list")).data.map((item: any) => item.kind);
    assert.equal(kinds[kinds.indexOf("crashed") + 1], state === "running" ? "started" : "stopped");
  }
});

test("el motivo de un rechazo se entiende", async (t) => {
  const { server, socketPath } = await emptyAgent(t);
  const reason = async (action: string) => (await ask(socketPath, action)).error.message;
  assert.equal(await reason("server.start"), "El server ya está prendido.");
  await ask(socketPath, "server.stop");
  assert.equal(await reason("server.stop"), "El server está guardando el mundo.");
  wait(server, 3);
  assert.equal(await reason("server.restart"), "El server está apagado.");
  await ask(socketPath, "server.start");
  assert.equal(await reason("server.stop"), "El server todavía está prendiendo.");
});

test("una caída se distingue de un apagado, y el server vuelve solo", async (t) => {
  const { server, socketPath } = await emptyAgent(t);
  assert.equal((await statusOf(socketPath)).crashedAt, null);
  server.crash();
  const fallen = await statusOf(socketPath);
  assert.equal(fallen.state, "starting");
  assert.equal(fallen.playersOnline, 0);
  wait(server, 10);
  const back = await statusOf(socketPath);
  assert.equal(back.state, "running");
  assert.equal(back.crashedAt, fallen.since);

  await kickEveryone(server);
  await ask(socketPath, "server.restart");
  assert.equal((await statusOf(socketPath)).crashedAt, null);
});

test("si no logra arrancar queda con problemas, y se puede volver a probar", async (t) => {
  const { server, socketPath } = await emptyAgent(t);
  await ask(socketPath, "server.stop");
  wait(server, 10);
  server.failNextStart();
  await ask(socketPath, "server.start");
  wait(server, 10);
  const { state, problem } = await statusOf(socketPath);
  assert.deepEqual([state, problem], ["problem", "start_failed"]);
  assert.equal((await ask(socketPath, "server.stop")).error.code, "invalid_state");

  assert.equal((await ask(socketPath, "server.start")).ok, true);
  assert.equal((await statusOf(socketPath)).problem, null);
  wait(server, 10);
  assert.equal(await stateOf(socketPath), "running");
});

test("si un apagado no termina queda con problemas, y se puede volver a probar", async (t) => {
  const { server, socketPath } = await emptyAgent(t);
  server.hangNextStop();
  await ask(socketPath, "server.stop");
  wait(server, 10);
  const { state, problem } = await statusOf(socketPath);
  assert.deepEqual([state, problem], ["problem", "stop_stuck"]);
  assert.equal((await ask(socketPath, "server.start")).error.code, "invalid_state");

  assert.equal((await ask(socketPath, "server.stop")).ok, true);
  wait(server, 10);
  assert.equal(await stateOf(socketPath), "stopped");
});

test("en la demo, los problemas se provocan desde la consola", async (t) => {
  const problems = { "simular caida": "running", "simular arranque fallido": "problem", "simular apagado trabado": "problem" };
  for (const [command, state] of Object.entries(problems)) {
    const { server, socketPath } = await emptyAgent(t);
    assert.equal((await ask(socketPath, "console.send", { command })).ok, true);
    if (command === "simular apagado trabado") await ask(socketPath, "server.stop");
    wait(server, 10);
    assert.equal(await stateOf(socketPath), state, command);
  }
});

const consoleTexts = async (socketPath: string) =>
  (await ask(socketPath, "console.history")).data.map((line: any) => line.text) as string[];

test("manda un comando a la consola y muestra la respuesta", async (t) => {
  const { socketPath } = await agentWith(t);
  assert.equal((await ask(socketPath, "console.send", { command: "say Hola a todos" })).ok, true);
  const [sent, answer] = (await consoleTexts(socketPath)).slice(-2);
  assert.equal(sent, "say Hola a todos");
  assert.equal(answer, "[Server] Hola a todos");
});

const consoleLines = async (socketPath: string) =>
  (await ask(socketPath, "console.history")).data as { id: number; at: number; kind: string; text: string; player?: string }[];
const isRcon = ({ kind }: { kind: string }) => kind === "rcon";

test("la demo arranca con un rato de registro inventado, de lo más viejo a lo más nuevo", async (t) => {
  const { socketPath } = await agentWith(t);
  const { now } = await statusOf(socketPath);
  const lines = await consoleLines(socketPath);
  const ids = lines.map(({ id }) => id);
  assert.deepEqual(ids, ids.toSorted((a, b) => a - b));
  assert.ok(lines.every(({ at }, i) => at <= now && at >= (lines[i - 1]?.at ?? 0)));
  // Los que están jugando entraron en algún momento, y algo dijeron.
  for (const name of ["MateAmargo", "Lunita22", "ElZorro"]) {
    assert.ok(lines.some(({ kind, player }) => kind === "join" && player === name), name);
  }
  for (const kind of ["chat", "warning", "rcon"]) assert.ok(lines.some((line) => line.kind === kind), kind);
  assert.ok(lines.filter((line) => !isRcon(line)).length <= 500);
  assert.equal(lines.filter(isRcon).length, 100);
});

test("la demo inventa las consultas por RCON, que se guardan aparte de las 500 líneas útiles", async (t) => {
  const { server, socketPath } = await agentWith(t);
  wait(server, 3 * 3600);
  const lines = await consoleLines(socketPath);
  assert.equal(lines.filter((line) => !isRcon(line)).length, 500);
  assert.equal(lines.filter(isRcon).length, 100);
  // Como en el server verdadero: cada consulta deja tres líneas, sin la IP de quien pregunta.
  const query = lines.findLastIndex(({ text }) => text === "Rcon issued server command: /list");
  assert.deepEqual(lines.slice(query - 1, query + 2).map(({ kind, text }) => [kind, text]), [
    ["rcon", "Thread RCON Client (IP oculta) started"],
    ["rcon", "Rcon issued server command: /list"],
    ["rcon", "Thread RCON Client (IP oculta) shutting down"],
  ]);
});

test("pide confirmación antes de un comando que puede hacer daño", async (t) => {
  const { socketPath } = await emptyAgent(t);
  const reply = await ask(socketPath, "console.send", { command: "stop" });
  assert.equal(reply.error.code, "needs_confirmation");
  assert.equal(await stateOf(socketPath), "running");

  assert.equal((await ask(socketPath, "console.send", { command: "stop", confirmed: true })).ok, true);
  assert.equal(await stateOf(socketPath), "stopping");
});

test("un comando es siempre una sola línea", async (t) => {
  const { socketPath } = await agentWith(t);
  for (const command of ["say hola\nstop", "say hola\rstop", "say \u0003", "say \u001b[2J", "", "   ", "x".repeat(257), 7]) {
    const reply = await ask(socketPath, "console.send", { command });
    assert.equal(reply.error.code, "invalid_params", JSON.stringify(command));
  }
  assert.equal(await stateOf(socketPath), "running");
});

test("no manda comandos con el server apagado", async (t) => {
  const { server, socketPath } = await emptyAgent(t);
  await ask(socketPath, "server.stop");
  wait(server, 10);
  assert.equal((await ask(socketPath, "console.send", { command: "list" })).error.code, "invalid_state");
});

const playerNamed = async (socketPath: string, name: string) =>
  (await ask(socketPath, "players.list")).data.find((player: any) => player.name === name);

test("echa a un jugador conectado", async (t) => {
  const { socketPath } = await agentWith(t);
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "online");
  assert.equal((await ask(socketPath, "players.kick", { name: "ElZorro" })).ok, true);
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "offline");
  assert.equal((await ask(socketPath, "server.status")).data.playersOnline, 2);
  assert.equal((await ask(socketPath, "players.kick", { name: "ElZorro" })).error.code, "invalid_state");
});

test("banea por nombre y por IP, y el baneado no vuelve a entrar", async (t) => {
  const { server, socketPath } = await agentWith(t);
  assert.equal((await ask(socketPath, "players.ban", { name: "ElZorro", withIp: true })).ok, true);
  const banned = await playerNamed(socketPath, "ElZorro");
  assert.equal(banned.status, "banned");
  assert.equal(banned.ipBanned, true);
  wait(server, 3600);
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "banned");

  assert.equal((await ask(socketPath, "players.unban", { name: "ElZorro" })).ok, true);
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "offline");
});

test("solo acepta nombres de jugador válidos y conocidos", async (t) => {
  const { socketPath } = await agentWith(t);
  for (const name of ["@a", "Mate Amargo", "Mate;stop", "../ops", "", "x".repeat(17), null]) {
    const reply = await ask(socketPath, "players.ban", { name });
    assert.equal(reply.error.code, "invalid_params", String(name));
  }
  assert.equal((await ask(socketPath, "players.ban", { name: "Nadie" })).error.code, "not_found");
});

test("no prende una lista blanca vacía sin confirmación", async (t) => {
  const { socketPath } = await agentWith(t);
  assert.deepEqual((await ask(socketPath, "whitelist.get")).data, { enabled: false, names: [] });
  assert.equal((await ask(socketPath, "whitelist.enable")).error.code, "needs_confirmation");

  await ask(socketPath, "whitelist.add", { name: "MateAmargo" });
  assert.equal((await ask(socketPath, "whitelist.enable")).ok, true);
  assert.deepEqual((await ask(socketPath, "whitelist.get")).data, { enabled: true, names: ["MateAmargo"] });

  await ask(socketPath, "whitelist.remove", { name: "MateAmargo" });
  await ask(socketPath, "whitelist.disable");
  assert.deepEqual((await ask(socketPath, "whitelist.get")).data, { enabled: false, names: [] });
});

/** Se suscribe a los avisos y los va juntando. */
async function subscribe(t: TestContext, socketPath: string) {
  const socket = connect(socketPath);
  t.after(() => socket.destroy());
  const events: any[] = [];
  let buffer = "";
  const ready = Promise.withResolvers<void>();
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const message of lines.map((text) => JSON.parse(text))) {
      if (message.event) events.push(message.event);
      else ready.resolve();
    }
  });
  socket.write(JSON.stringify({ id: 1, action: "events.subscribe" }) + "\n");
  await ready.promise;
  const until = async (type: string, matches: (event: any) => boolean = () => true) => {
    for (let i = 0; i < 100; i++) {
      const found = events.find((event) => event.type === type && matches(event));
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`No llegó el aviso "${type}"`);
  };
  return { until };
}

test("avisa en vivo lo que pasa en el server", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const { until } = await subscribe(t, socketPath);

  await ask(socketPath, "console.send", { command: "say probando" });
  await until("console", (event) => event.line.text === "[Server] probando");

  await ask(socketPath, "players.kick", { name: "ElZorro" });
  const { players } = await until("players", (event) => event.players.some((player: any) => player.name === "ElZorro" && player.status === "offline"));
  assert.equal(players.length, 6);

  wait(server, 2);
  const { sample } = await until("metrics");
  assert.ok(sample.tps > 15 && sample.tps <= 20);

  await ask(socketPath, "server.stop");
  await until("status", (event) => event.status.shutdown !== null);
  wait(server, 10);
  await until("status", (event) => event.status.state === "stopping");
  wait(server, 5);
  await until("status", (event) => event.status.state === "stopped");
});

test("da el historial de uso de cada período", async (t) => {
  const now = Date.UTC(2026, 0, 31, 12);
  const { socketPath } = await agentWith(t, new SimulatedServer({ seed: 1, now }));
  const hours = { "1h": 1, "24h": 24, "7d": 7 * 24, "30d": 30 * 24 };
  for (const [range, length] of Object.entries(hours)) {
    const { data } = await ask(socketPath, "metrics.history", { range });
    assert.ok(data.length >= 100 && data.length <= 400, `${range}: ${data.length} muestras`);
    assert.equal(data.at(-1).at, now);
    assert.equal(now - data[0].at, length * 3_600_000);
    // Como lo guardado del server de verdad, cada punto de un período largo dice qué tramo resume, para dibujarlos seguidos.
    if (range !== "1h") assert.ok(data.every(({ span }: { span: number }) => span === data[1].at - data[0].at), range);
    for (const sample of data) {
      assert.ok(sample.tps >= 0 && sample.tps <= 20);
      assert.ok(sample.memoryMb > 0 && sample.memoryMb <= 4096);
      assert.ok(sample.cpuPercent >= 0 && sample.cpuPercent <= 100);
      assert.ok(Number.isInteger(sample.players) && sample.players >= 0);
    }
  }
  assert.equal((await ask(socketPath, "metrics.history", { range: "1y" })).error.code, "invalid_params");
});

test("lleva la actividad, sin el chat", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const list = async () => (await ask(socketPath, "activity.list")).data as { id: number; at: number; kind: string; player?: string }[];
  const before = await list();
  const { data: players } = await ask(socketPath, "players.list");
  // Los que ya están jugando también tienen su entrada, a la misma hora.
  for (const { name, since } of players.filter((player: any) => player.status === "online")) {
    assert.ok(before.some(({ kind, player, at }) => kind === "join" && player === name && at === since), name);
  }

  server.join("Cactus_7");
  server.chat("Cactus_7", "hola");
  await ask(socketPath, "players.kick", { name: "ElZorro" });
  server.crash();
  wait(server, 6);
  await ask(socketPath, "server.stop");
  wait(server, 13);
  server.failNextStart();
  await ask(socketPath, "server.start");
  wait(server, 6);
  const news = (await list()).slice(before.length);
  assert.deepEqual(news.slice(0, 2).map(({ kind, player }) => [kind, player]), [["join", "Cactus_7"], ["leave", "ElZorro"]]);
  assert.deepEqual(news.map(({ kind }) => kind).filter((kind) => kind !== "join" && kind !== "leave"), ["crashed", "started", "stopped", "start_failed"]);
  const ids = (await list()).map(({ id }) => id);
  assert.deepEqual(ids, ids.toSorted((a, b) => a - b));

  await ask(socketPath, "server.start");
  wait(server, 6);
  for (let i = 0; i < 60; i++) {
    server.crash();
    wait(server, 6);
  }
  assert.ok((await list()).length <= 50);
});

test("mientras está apagado no hay muestras de uso, ni inventadas ni en cero", async (t) => {
  const { server, socketPath } = await agentWith(t);
  await ask(socketPath, "server.stop");
  wait(server, 13);
  const { data: off } = await ask(socketPath, "server.status");
  wait(server, 600);
  await ask(socketPath, "server.start");
  wait(server, 6);
  const { data: on } = await ask(socketPath, "server.status");
  wait(server, 120);
  const { data: samples } = await ask(socketPath, "metrics.history", { range: "1h" });
  assert.deepEqual(samples.filter(({ at }: { at: number }) => at > off.since && at < on.since), []);
  assert.ok(samples.some(({ at }: { at: number }) => at < off.since) && samples.some(({ at }: { at: number }) => at > on.since));
  assert.ok(samples.length < 140);
});

test("solo el usuario del agente y su grupo pueden usar el socket", async (t) => {
  const { socketPath } = await agentWith(t);
  assert.equal((await stat(socketPath)).mode & 0o777, 0o660);
});

test("arranca aunque haya quedado un socket viejo, pero no pisa a otro agente", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mc-panel-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const socketPath = join(dir, "agent.sock");
  const options = { server: new SimulatedServer({ seed: 1 }), socketPath };

  spawnSync(process.execPath, ["-e", "require('net').createServer().listen(process.argv[1], () => process.kill(process.pid, 'SIGKILL'))", socketPath]);
  assert.ok((await stat(socketPath)).isSocket());
  const first = await startAgent(options);
  assert.equal((await ask(socketPath, "server.status")).ok, true);

  await assert.rejects(startAgent(options), /ya hay un agente/i);
  assert.equal((await ask(socketPath, "server.status")).ok, true);
  await first.close();
});
