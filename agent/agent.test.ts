import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { actions } from "./actions.ts";
import { startAgent } from "./agent.ts";
import type { ActivityItem, Cheat, ConsoleLine, MetricsSample, ServerEvent, UsageHistory } from "./minecraft-server.ts";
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
const READS = ["server.status", "console.history", "players.list", "whitelist.get", "activity.list", "activity.page", "activity.players", "cheats.list", "cheats.page", "cheats.players", "metrics.recent", "metrics.history"];

test("cada acción declara si mira o cambia", () => {
  for (const [name, { changes }] of Object.entries(actions)) assert.equal(changes, !READS.includes(name), name);
});

test("en solo lectura, todo lo que cambia algo contesta lo mismo y no hace nada", async (t) => {
  const { server, socketPath } = await agentWith(t, new SimulatedServer({ seed: 1, readOnly: true }));
  const picture = async () => JSON.stringify([await server.status(), await server.players(), await server.whitelist(), await server.consoleHistory(), await server.activity()]);
  const before = await picture();
  // Con parámetros buenos, malos y sin confirmar: el motivo es siempre el mismo.
  for (const params of [{}, { name: "ElZorro" }, { command: "stop" }, { command: "say hola\nstop" }, { command: "list" }, { nada: 1 }]) {
    for (const action of Object.keys(actions).filter((name) => !READS.includes(name))) {
      const { ok, error } = await ask(socketPath, action, params);
      assert.deepEqual([ok, error], [false, { code: "read_only", message: "El agente está en solo lectura: puede mirar el server, pero no cambiar nada." }], action);
    }
  }
  assert.equal(await picture(), before);

  assert.equal((await statusOf(socketPath)).readOnly, true);
  for (const action of READS) assert.equal((await ask(socketPath, action, action === "metrics.history" ? { range: "24h" } : {})).ok, true, action);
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
    assert.deepEqual(shutdown, { at: now + 10_000, restart: action === "server.restart", announced: true });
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

test("stop y restart escritos de cualquier forma hacen lo mismo que Apagar y Reiniciar, sin confirmación", async (t) => {
  const written = {
    stop: ["stop", "STOP", "/stop", "  Stop  ", "/ stop", "minecraft:stop", "stop ya"],
    restart: ["restart", "/RESTART", " restart ", "spigot:restart"],
  };
  for (const [power, commands] of Object.entries(written)) {
    for (const command of commands) {
      const { server, socketPath } = await agentWith(t);
      assert.equal((await ask(socketPath, "console.send", { command })).ok, true, command);
      // Como con los botones: se avisa a los que juegan y se espera.
      assert.equal((await statusOf(socketPath)).shutdown?.restart, power === "restart", command);
      // Lo escrito aparece antes del aviso, como cualquier comando.
      const [sent, notice] = (await consoleLines(socketPath)).slice(-2);
      assert.deepEqual([sent!.kind, sent!.text], ["command", command.trim()], command);
      assert.match(notice!.text, /^\[Server\] El server se (apaga|reinicia) en 10 segundos\.$/, command);
      wait(server, 10);
      assert.equal(await stateOf(socketPath), "stopping", command);
      wait(server, 60);
      // Apagado desde la consola, queda apagado: no lo vuelve a prender nadie.
      assert.equal(await stateOf(socketPath), power === "stop" ? "stopped" : "running", command);
    }
  }
});

/** Lo que se hizo desde el panel además de lo inventado, de lo más viejo a lo más nuevo, sin el número ni la hora. */
async function doneFromPanel(socketPath: string) {
  const invented = (await new SimulatedServer({ seed: 1 }).activity()).at(-1)!.id;
  return ((await ask(socketPath, "activity.list")).data as ActivityItem[]).filter(({ by, id }) => by && id > invented).map(({ id, at, ...action }) => action);
}

test("prender, apagar y reiniciar quedan en la bitácora con la cuenta que lo pidió, solo si el server lo aceptó", async (t) => {
  const { server, socketPath } = await agentWith(t);
  assert.equal((await ask(socketPath, "server.start", {}, "Lunita22")).ok, false);
  assert.equal((await ask(socketPath, "server.restart", {}, "Lunita22")).ok, true);
  assert.equal((await ask(socketPath, "server.stop", {}, "ElZorro")).ok, false);
  wait(server, 60);
  // Escrito en la consola es lo mismo.
  await ask(socketPath, "console.send", { command: "/stop" }, "TintaRoja");
  wait(server, 60);
  await ask(socketPath, "server.start", {}, "MateAmargo");
  assert.deepEqual(await doneFromPanel(socketPath), [{ kind: "restart", by: "Lunita22" }, { kind: "stop", by: "TintaRoja" }, { kind: "start", by: "MateAmargo" }]);
});

test("echar, banear y sacar un ban quedan con quién y a quién, sin ninguna IP", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const { data: before } = await ask(socketPath, "activity.list");
  await ask(socketPath, "players.kick", { name: "ElZorro", reason: "entrá desde 203.0.113.7" }, "TintaRoja");
  await ask(socketPath, "players.kick", { name: "ElZorro" }, "TintaRoja");
  await ask(socketPath, "players.ban", { name: "Lunita22", withIp: true });
  await ask(socketPath, "players.ban", { name: "Lunita22", withIp: true });
  await ask(socketPath, "players.ban", { name: "ElZorro" });
  // De él no se conoce la IP: aunque se pida, no se la incluye.
  await ask(socketPath, "players.ban", { name: "PampaDev", withIp: true });
  await ask(socketPath, "players.unban", { name: "Lunita22" });
  await ask(socketPath, "players.unban", { name: "Lunita22" });
  assert.deepEqual(await doneFromPanel(socketPath), [
    { kind: "kick", player: "ElZorro", by: "TintaRoja" }, { kind: "ban", player: "Lunita22", withIp: true, by: "MateAmargo" }, { kind: "ban", player: "ElZorro", by: "MateAmargo" },
    { kind: "ban", player: "PampaDev", by: "MateAmargo" }, { kind: "unban", player: "Lunita22", by: "MateAmargo" },
  ]);
  const { data: after } = await ask(socketPath, "activity.list");
  assert.ok(after.length > 0 && before.length > 0);
  assert.doesNotMatch(JSON.stringify(after), /\d+\.\d+\.\d+/);
  assert.equal((await server.players()).filter(({ status }) => status === "banned").length, 3);
});

test("los cambios de la lista blanca quedan con la cuenta que los hizo", async (t) => {
  const { socketPath } = await agentWith(t);
  await ask(socketPath, "whitelist.enable");
  await ask(socketPath, "whitelist.add", { name: "Nueva_1" });
  await ask(socketPath, "whitelist.add", { name: "nueva_1" });
  await ask(socketPath, "whitelist.enable", {}, "TintaRoja");
  await ask(socketPath, "whitelist.remove", { name: "Nueva_1" });
  await ask(socketPath, "whitelist.disable");
  await ask(socketPath, "whitelist.disable");
  const by = "MateAmargo";
  assert.deepEqual(await doneFromPanel(socketPath), [
    { kind: "whitelist_add", player: "Nueva_1", by }, { kind: "whitelist_on", by: "TintaRoja" }, { kind: "whitelist_remove", player: "Nueva_1", by }, { kind: "whitelist_off", by },
  ]);
});

test("sin decir qué cuenta lo pide no se cambia nada", async (t) => {
  const { socketPath } = await agentWith(t);
  for (const account of [null, "", "  ", 7, ["MateAmargo"], "Mate\nAmargo", "a".repeat(65)]) {
    const { error } = await ask(socketPath, "server.stop", {}, account);
    assert.deepEqual([error?.code, error?.message], ["invalid_request", "Falta decir qué cuenta lo pide."], JSON.stringify(account));
  }
  assert.equal((await raw(socketPath, '{"id":1,"action":"server.stop"}\n')).error.code, "invalid_request");
  assert.equal((await statusOf(socketPath)).shutdown, null);
  // Para mirar no hace falta.
  assert.equal((await ask(socketPath, "players.list", {}, null)).ok, true);
});

test("una cuenta que pide cambios sin parar se frena sola, y las demás siguen", async (t) => {
  let now = Date.now();
  const { socketPath } = await serve(t, new SimulatedServer({ seed: 1 }), () => now);
  const say = (account: string) => ask(socketPath, "console.send", { command: "say hola" }, account);
  const replies = await Promise.all(Array.from({ length: 80 }, () => say("MateAmargo")));
  assert.equal(replies.filter(({ ok }) => ok).length, 60);
  const { error } = await ask(socketPath, "server.stop");
  assert.deepEqual([error.code, /demasiadas cosas seguidas/.test(error.message)], ["invalid_state", true]);
  // Mirar puede siempre, y otra cuenta también cambia.
  assert.equal((await ask(socketPath, "console.history")).ok, true);
  assert.equal((await say("ElZorro")).ok, true);
  now += 10_000;
  assert.equal((await Promise.all(Array.from({ length: 20 }, () => say("MateAmargo")))).filter(({ ok }) => ok).length, 10);
  // Si se corrige la hora de la máquina para atrás, no se la hace esperar de más.
  now -= 3_600_000;
  assert.equal((await say("MateAmargo")).ok, false);
  now += 2000;
  assert.equal((await say("MateAmargo")).ok, true);
});

test("lo que solo se parece a stop o restart va a la consola como cualquier comando", async (t) => {
  for (const command of ["stopwatch", "say stop", "say restart ya", "tellraw @a stop", "plugin:stop", "execute as @a run say stop"]) {
    const { socketPath } = await agentWith(t);
    assert.equal((await ask(socketPath, "console.send", { command })).ok, true, command);
    assert.deepEqual([(await statusOf(socketPath)).shutdown, await stateOf(socketPath)], [null, "running"], command);
    assert.ok((await consoleTexts(socketPath)).includes(command), command);
  }
});

test("stop o restart dentro de execute o return se rechazan, porque no avisarían a los que juegan", async (t) => {
  const { socketPath } = await agentWith(t);
  const hidden = ["execute run stop", "execute as @a run minecraft:stop", "EXECUTE if entity @a run /restart", "return run stop", "sudo ElZorro stop", "essentials:esudo ElZorro /minecraft:stop", "execute as @a run return run paper:restart",
    // Un objetivo o un jugador que se llama run: el que vale es el segundo.
    "execute unless score run x matches 1 run stop", "execute as run run stop"];
  for (const command of hidden) {
    const { error } = await ask(socketPath, "console.send", { command });
    assert.deepEqual([error.code, error.message], ["invalid_params", "Para apagar o reiniciar, escribí stop o restart solos: así se avisa a los que juegan."], command);
  }
  assert.deepEqual([(await statusOf(socketPath)).shutdown, await stateOf(socketPath)], [null, "running"]);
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
    assert.equal(kinds[kinds.lastIndexOf("crashed") + 1], state === "running" ? "started" : "stopped");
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

/** Hace algo y devuelve lo que apareció en la consola mientras tanto, sin lo de RCON. */
async function consoleDuring(socketPath: string, act: () => Promise<unknown>) {
  const before = (await consoleLines(socketPath)).at(-1)!.id;
  await act();
  return (await consoleLines(socketPath)).filter(({ id, kind }) => id > before && kind !== "rcon").map(({ kind, text }) => `${kind}: ${text}`);
}

/** Manda un comando y devuelve lo que apareció en la consola: el comando y lo que contestó el server. */
const exchange = (socketPath: string, command: string) =>
  consoleDuring(socketPath, async () => assert.equal((await ask(socketPath, "console.send", { command })).ok, true, command));

test("el server simulado contesta como Minecraft a los comandos comunes", async (t) => {
  const { socketPath } = await agentWith(t);
  const answers: Record<string, (string | RegExp)[]> = {
    "list": ["There are 3 of a max of 20 players online: MateAmargo, Lunita22, ElZorro"],
    // El prefijo del server, la barra y las mayúsculas se leen igual que para stop.
    "/Paper:LIST": ["There are 3 of a max of 20 players online: MateAmargo, Lunita22, ElZorro"],
    "/TPS": [/^TPS from last 1m, 5m, 15m: (1\d|20)\.\d, (1\d|20)\.\d, (1\d|20)\.\d$/],
    "say  Hola a  todos": ["[Server] Hola a  todos"],
    "save-all": ["Saving the game (this may take a moment!)", "Saved the game"],
    "time set day": ["Set the time to 1000"],
    "minecraft:time set 18000": ["Set the time to 18000"],
    "weather thunder": ["Set the weather to rain & thunder"],
    "gamemode creative mateamargo": ["Set MateAmargo's game mode to Creative Mode", "MateAmargo quedó en creativo desde la consola"],
    "gamemode survival @a": [
      "Set MateAmargo's game mode to Survival Mode", "MateAmargo volvió a supervivencia desde la consola", "Set Lunita22's game mode to Survival Mode",
      "Set ElZorro's game mode to Survival Mode", "ElZorro volvió a supervivencia desde la consola",
    ],
    "give ElZorro minecraft:diamond_sword": ["Gave 1 [Diamond Sword] to ElZorro"],
    "give ElZorro oak_log 32": ["Gave 32 [Oak Log] to ElZorro"],
    "op Cactus_7": ["Made Cactus_7 a server operator", "Cactus_7 recibió op desde la consola"],
    "op cactus_7": ["Nothing changed. The player already is an operator"],
    "deop cactus_7": ["Made Cactus_7 no longer a server operator", "Cactus_7 perdió el op desde la consola"],
    "deop Cactus_7": ["Nothing changed. The player is not an operator"],
    "help": ["Este server es simulado. Entiende: list, tps, say, save-all, time, weather, gamemode, give, op, deop, kick, ban, ban-ip, pardon, pardon-ip, whitelist, help y simular."],
  };
  for (const [command, answer] of Object.entries(answers)) {
    const [sent, ...replies] = await exchange(socketPath, command);
    assert.equal(sent, `command: ${command}`);
    assert.equal(replies.length, answer.length, command);
    answer.forEach((expected, i) => assert.match(replies[i]!, typeof expected === "string" ? new RegExp(`^info: ${RegExp.escape(expected)}$`) : new RegExp(`^info: ${expected.source.slice(1)}`), command));
  }
});

test("en el server simulado, echar, banear y la lista blanca desde la consola cambian lo mismo que los botones", async (t) => {
  const { socketPath } = await agentWith(t);
  assert.deepEqual(await exchange(socketPath, "kick ElZorro"), ["command: kick ElZorro", "info: Kicked ElZorro: Kicked by an operator", "leave: ElZorro left the game"]);
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "offline");
  assert.deepEqual(await exchange(socketPath, "kick ElZorro"), ["command: kick ElZorro", "info: No player was found"]);

  assert.deepEqual(await exchange(socketPath, "ban Lunita22 se portó mal"), ["command: ban Lunita22 se portó mal", "info: Banned Lunita22: se portó mal", "leave: Lunita22 left the game"]);
  assert.deepEqual([(await playerNamed(socketPath, "Lunita22")).status, (await playerNamed(socketPath, "Lunita22")).ipBan], ["banned", null]);
  assert.deepEqual(await exchange(socketPath, "ban Lunita22"), ["command: ban Lunita22", "info: Nothing changed. The player is already banned"]);
  assert.deepEqual(await exchange(socketPath, "pardon Lunita22"), ["command: pardon Lunita22", "info: Unbanned Lunita22"]);
  assert.equal((await playerNamed(socketPath, "Lunita22")).status, "offline");
  assert.deepEqual(await exchange(socketPath, "ban Nadie"), ["command: ban Nadie", "info: That player does not exist"]);

  assert.deepEqual(await exchange(socketPath, "whitelist list"), ["command: whitelist list", "info: There are no whitelisted players"]);
  assert.deepEqual(await exchange(socketPath, "whitelist add MateAmargo"), ["command: whitelist add MateAmargo", "info: Added MateAmargo to the whitelist"]);
  assert.deepEqual(await exchange(socketPath, "whitelist on"), ["command: whitelist on", "info: Whitelist is now turned on"]);
  assert.deepEqual((await ask(socketPath, "whitelist.get")).data, { enabled: true, names: ["MateAmargo"] });
  assert.deepEqual(await exchange(socketPath, "whitelist list"), ["command: whitelist list", "info: There are 1 whitelisted player(s): MateAmargo"]);
  assert.deepEqual(await exchange(socketPath, "whitelist remove MateAmargo"), ["command: whitelist remove MateAmargo", "info: Removed MateAmargo from the whitelist"]);
  assert.deepEqual(await exchange(socketPath, "whitelist off"), ["command: whitelist off", "info: Whitelist is now turned off"]);
  assert.deepEqual((await ask(socketPath, "whitelist.get")).data, { enabled: false, names: [] });
});

test("desde la consola, la lista blanca contesta como Minecraft cuando no hay nada que cambiar", async (t) => {
  const { socketPath } = await agentWith(t);
  // Si ya jugó, queda escrito como él. Si no, como se escribió.
  assert.deepEqual(await exchange(socketPath, "whitelist add lunita22"), ["command: whitelist add lunita22", "info: Added Lunita22 to the whitelist"]);
  assert.deepEqual(await exchange(socketPath, "whitelist add nuevo_22"), ["command: whitelist add nuevo_22", "info: Added nuevo_22 to the whitelist"]);
  assert.deepEqual(await exchange(socketPath, "whitelist add LUNITA22"), ["command: whitelist add LUNITA22", "info: Player is already whitelisted"]);
  assert.deepEqual(await exchange(socketPath, "whitelist remove Cactus_7"), ["command: whitelist remove Cactus_7", "info: Player is not whitelisted"]);
  assert.deepEqual(await exchange(socketPath, "whitelist add Mate;stop"), ["command: whitelist add Mate;stop", "info: That player does not exist"]);
  assert.deepEqual(await exchange(socketPath, "whitelist off"), ["command: whitelist off", "info: Whitelist is already turned off"]);
  assert.deepEqual(await exchange(socketPath, "whitelist on"), ["command: whitelist on", "info: Whitelist is now turned on"]);
  assert.deepEqual(await exchange(socketPath, "whitelist on"), ["command: whitelist on", "info: Whitelist is already turned on"]);
  assert.deepEqual(await exchange(socketPath, "whitelist list"), ["command: whitelist list", "info: There are 2 whitelisted player(s): Lunita22, nuevo_22"]);
  assert.deepEqual((await ask(socketPath, "whitelist.get")).data, { enabled: true, names: ["Lunita22", "nuevo_22"] });
});

test("desde la consola, ban-ip y pardon-ip contestan como Minecraft, y la IP no se ve", async (t) => {
  const { socketPath } = await agentWith(t);
  assert.deepEqual(await exchange(socketPath, "ban-ip ElZorro"), [
    "command: ban-ip ElZorro",
    "info: Banned IP (IP oculta): Banned by an operator",
    "info: This ban affects 1 player(s): ElZorro",
    "leave: ElZorro left the game",
  ]);
  // El motivo no lleva su nombre: es otro ban.
  assert.equal((await playerNamed(socketPath, "ElZorro")).ipBan, "other");
  assert.deepEqual(await exchange(socketPath, "ban-ip Cactus_7"), ["command: ban-ip Cactus_7", "info: Invalid IP address or unknown player"]);
  assert.deepEqual(await exchange(socketPath, "ban-ip 198.51.100.7 por las dudas"), [
    "command: ban-ip (IP oculta) por las dudas",
    "info: Banned IP (IP oculta): por las dudas",
  ]);
  assert.deepEqual(await exchange(socketPath, "ban-ip 198.51.100.7"), ["command: ban-ip (IP oculta)", "info: Nothing changed. That IP is already banned"]);
  assert.deepEqual(await exchange(socketPath, "pardon-ip 198.51.100.7"), ["command: pardon-ip (IP oculta)", "info: Unbanned IP (IP oculta)"]);
  assert.deepEqual(await exchange(socketPath, "pardon-ip 198.51.100.7"), ["command: pardon-ip (IP oculta)", "info: Nothing changed. That IP isn't banned"]);
  assert.deepEqual(await exchange(socketPath, "pardon-ip ElZorro"), ["command: pardon-ip ElZorro", "info: Invalid IP address"]);
});

test("la IP de un jugador nunca sale del agente", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const { events, until } = await subscribe(t, socketPath);
  server.join("PampaDev");
  await done(socketPath, "players.ban", { name: "ElZorro", withIp: true, reason: "chau" });
  await done(socketPath, "players.kick", { name: "PampaDev" });
  await done(socketPath, "console.send", { command: "ban-ip Lunita22" });
  await done(socketPath, "players.unban", { name: "ElZorro" });
  // El último aviso: queda libre del todo.
  await until("players", (event) => event.players.some((player: any) => player.name === "ElZorro" && player.status === "offline" && player.ipBan === null));
  const seen = JSON.stringify([events, ...(await Promise.all(["players.list", "console.history", "activity.list"].map((action) => ask(socketPath, action))))]);
  assert.ok(seen.includes("(IP oculta)"));
  assert.doesNotMatch(seen, /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/);
});

test("a lo que no entiende, el server simulado le contesta como Minecraft", async (t) => {
  const { socketPath } = await agentWith(t);
  const unknown = (shown: string) => ["info: Unknown or incomplete command. See below for error", `info: ${shown}<--[HERE]`];
  assert.deepEqual((await exchange(socketPath, "volar")).slice(1), unknown("volar"));
  assert.deepEqual((await exchange(socketPath, "time set")).slice(1), unknown("time set"));
  // Como Minecraft, de lo largo muestra solo el final.
  assert.deepEqual((await exchange(socketPath, "weather nieve")).slice(1), unknown("...ther nieve"));
  assert.deepEqual((await exchange(socketPath, "say")).slice(1), unknown("say"));
  for (const command of ["weather toString", "time set constructor", "gamemode __proto__ MateAmargo"]) {
    assert.equal((await exchange(socketPath, command))[1], "info: Unknown or incomplete command. See below for error", command);
  }
  assert.deepEqual((await exchange(socketPath, "gamemode creative Nadie")).slice(1), ["info: No player was found"]);
  // Cactus_7 jugó, pero no está conectado.
  assert.deepEqual((await exchange(socketPath, "give Cactus_7 diamond")).slice(1), ["info: No player was found"]);
  // Con el prefijo de un plugin es otro comando.
  assert.deepEqual((await exchange(socketPath, "otro:list")).slice(1), unknown("otro:list"));
});

const consoleLines = async (socketPath: string) =>
  (await ask(socketPath, "console.history")).data as ConsoleLine[];
const isRcon = ({ kind }: ConsoleLine) => kind === "rcon";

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

test("ningún comando pide confirmación, aunque moleste a alguien", async (t) => {
  const { socketPath } = await agentWith(t);
  for (const command of ["op MateAmargo", "kick ElZorro", "whitelist on", "kill @e[type=cow]", "execute as @a run kill @s", "confirmed"]) {
    const reply = await ask(socketPath, "console.send", { command });
    assert.equal(reply.ok, true, command);
  }
  // Ya no hay nada que confirmar.
  assert.equal((await ask(socketPath, "console.send", { command: "list", confirmed: true })).error.code, "invalid_params");
});

test("un comando es siempre una sola línea, y si no se puede mandar dice por qué", async (t) => {
  const { socketPath } = await agentWith(t);
  const lines = "El comando tiene varias líneas. Va uno por vez, en una sola línea.";
  const control = "El comando tiene caracteres de control, como un tabulador, que la consola no acepta.";
  const rejected: [unknown, string][] = [
    ["say hola\nstop", lines],
    ["say hola\rstop", lines],
    ["say hola\r\nstop\n", lines],
    ["say hola\u2028stop", lines],
    ["say hola\u0085stop", lines],
    ["say \u0003", control],
    ["say \u001b[2J", control],
    ["say a\tb", control],
    ["say \u202Eolleh", "El comando tiene caracteres invisibles o rotos que la consola no acepta."],
    ["say \u2066hola\u2069", "El comando tiene caracteres invisibles o rotos que la consola no acepta."],
    ["say \ud800", "El comando tiene caracteres invisibles o rotos que la consola no acepta."],
    ["", "Escribí un comando."],
    ["   ", "Escribí un comando."],
    ["say " + "x".repeat(253), "El comando es demasiado largo: puede tener hasta 256 caracteres y tiene 257."],
    [7, "El comando tiene que ser texto."],
  ];
  for (const [command, message] of rejected) {
    const { error } = await ask(socketPath, "console.send", { command });
    assert.deepEqual([error.code, error.message], ["invalid_params", message], JSON.stringify(command));
  }
  assert.equal(await stateOf(socketPath), "running");
  assert.equal((await consoleTexts(socketPath)).filter((text) => text.startsWith("say ")).length, 0);

  // Una línea copiada con su salto al final sirve, el largo justo también, y un emoji armado con varios, como una familia.
  for (const command of ["list\n", "  say hola  ", "say " + "x".repeat(252), "say \u{1F468}\u200D\u{1F469}\u200D\u{1F467}"]) {
    assert.equal((await ask(socketPath, "console.send", { command })).ok, true, JSON.stringify(command));
    assert.ok((await consoleTexts(socketPath)).includes(command.trim()), JSON.stringify(command));
  }
});

test("no manda comandos con el server apagado", async (t) => {
  const { server, socketPath } = await emptyAgent(t);
  await ask(socketPath, "server.stop");
  wait(server, 10);
  assert.equal((await ask(socketPath, "console.send", { command: "list" })).error.code, "invalid_state");
});

const playerNamed = async (socketPath: string, name: string) =>
  (await ask(socketPath, "players.list")).data.find((player: any) => player.name === name);

/** Pide una acción que tiene que salir bien. */
async function done(socketPath: string, action: string, params: object) {
  const reply = await ask(socketPath, action, params);
  assert.equal(reply.ok, true, `${action}: ${reply.error?.message}`);
  return reply.data;
}

test("echa a un jugador conectado con un motivo, que ve en su pantalla, y en la consola queda lo que se mandó", async (t) => {
  const { socketPath } = await agentWith(t);
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "online");
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.kick", { name: "ElZorro", reason: "  Andá a dormir  " })), [
    "command: kick ElZorro Andá a dormir",
    "info: Kicked ElZorro: Andá a dormir",
    "leave: ElZorro left the game",
  ]);
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "offline");
  assert.equal((await statusOf(socketPath)).playersOnline, 2);
  // Sin motivo, o con uno en blanco, ve el del juego.
  for (const [name, reason] of [["Lunita22", undefined], ["MateAmargo", "   "]]) {
    assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.kick", { name, reason })), [
      `command: kick ${name}`,
      `info: Kicked ${name}: Kicked by an operator`,
      `leave: ${name} left the game`,
    ]);
  }
});

/** Pide una acción que tiene que salir mal, y devuelve el código y el motivo. */
async function refused(socketPath: string, action: string, params: object) {
  const { ok, error } = await ask(socketPath, action, params);
  assert.equal(ok, false, action);
  return [error.code, error.message];
}

test("echar dice por qué no se pudo, y no cambia nada", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const before = await consoleLines(socketPath);
  assert.deepEqual(await refused(socketPath, "players.kick", { name: "Cactus_7" }), ["invalid_state", "Cactus_7 no está conectado."]);
  assert.deepEqual(await refused(socketPath, "players.kick", { name: "RompeTodo99" }), ["invalid_state", "RompeTodo99 no está conectado."]);
  assert.deepEqual(await refused(socketPath, "players.kick", { name: "Nadie" }), ["not_found", "Nadie nunca jugó en este server."]);
  assert.deepEqual(await consoleLines(socketPath), before);

  await kickEveryone(server);
  await ask(socketPath, "server.stop");
  wait(server, 3);
  assert.deepEqual(await refused(socketPath, "players.kick", { name: "ElZorro" }), ["invalid_state", "ElZorro no está conectado."]);
});

test("banea por nombre y por IP: el motivo del ban de la IP lleva su nombre, y en la consola la IP no se ve", async (t) => {
  const { server, socketPath } = await agentWith(t);
  assert.equal((await playerNamed(socketPath, "ElZorro")).ipKnown, true);
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.ban", { name: "ElZorro", withIp: true, reason: "Rompió la granja" })), [
    "command: ban ElZorro Rompió la granja",
    "info: Banned ElZorro: Rompió la granja",
    "leave: ElZorro left the game",
    "command: ban-ip (IP oculta) ElZorro: Rompió la granja",
    "info: Banned IP (IP oculta): ElZorro: Rompió la granja",
  ]);
  const banned = await playerNamed(socketPath, "ElZorro");
  assert.deepEqual([banned.status, banned.since, banned.ipBan], ["banned", (await statusOf(socketPath)).now, "own"]);
  // Sin motivo, el del ban de la IP es solo el nombre.
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.ban", { name: "Lunita22", withIp: true })), [
    "command: ban Lunita22",
    "info: Banned Lunita22: Banned by an operator",
    "leave: Lunita22 left the game",
    "command: ban-ip (IP oculta) Lunita22",
    "info: Banned IP (IP oculta): Lunita22",
  ]);
  // Solo el nombre, de alguien que no está conectado.
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.ban", { name: "Cactus_7", withIp: false })), [
    "command: ban Cactus_7",
    "info: Banned Cactus_7: Banned by an operator",
  ]);
  assert.deepEqual([(await playerNamed(socketPath, "Cactus_7")).status, (await playerNamed(socketPath, "Cactus_7")).ipBan], ["banned", null]);

  wait(server, 3600);
  for (const name of ["ElZorro", "Lunita22", "Cactus_7"]) assert.equal((await playerNamed(socketPath, name)).status, "banned", name);
});

test("si no se conoce su IP, banea solo el nombre; la IP se conoce cuando entra", async (t) => {
  const { server, socketPath } = await agentWith(t);
  // Jugó antes de que arrancara el server, así que no está en el registro.
  assert.equal((await playerNamed(socketPath, "PampaDev")).ipKnown, false);
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.ban", { name: "PampaDev", withIp: true, reason: "spam" })), [
    "command: ban PampaDev spam",
    "info: Banned PampaDev: spam",
  ]);
  const banned = await playerNamed(socketPath, "PampaDev");
  assert.deepEqual([banned.status, banned.ipBan], ["banned", null]);

  await done(socketPath, "players.unban", { name: "PampaDev" });
  server.join("PampaDev");
  assert.equal((await playerNamed(socketPath, "PampaDev")).ipKnown, true);
});

test("sacar el ban libera el nombre y también la IP, y puede volver a entrar", async (t) => {
  const { server, socketPath } = await agentWith(t);
  await done(socketPath, "players.ban", { name: "ElZorro", withIp: true });
  assert.throws(() => server.join("ElZorro"), /ElZorro no puede entrar/);
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.unban", { name: "ElZorro" })), [
    "command: pardon ElZorro",
    "info: Unbanned ElZorro",
    "command: pardon-ip (IP oculta)",
    "info: Unbanned IP (IP oculta)",
  ]);
  const freed = await playerNamed(socketPath, "ElZorro");
  assert.deepEqual([freed.status, freed.since, freed.ipBan], ["offline", (await statusOf(socketPath)).now, null]);
  server.join("ElZorro");
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "online");
});

test("si al nombre le sacaron el ban desde la consola, la IP sigue baneada hasta que se le saca el ban desde el panel", async (t) => {
  const { server, socketPath } = await agentWith(t);
  await done(socketPath, "players.ban", { name: "ElZorro", withIp: true });
  assert.deepEqual(await exchange(socketPath, "pardon ElZorro"), ["command: pardon ElZorro", "info: Unbanned ElZorro"]);
  const half = await playerNamed(socketPath, "ElZorro");
  assert.deepEqual([half.status, half.ipBan], ["offline", "own"]);
  assert.throws(() => server.join("ElZorro"), /ElZorro no puede entrar/);
  wait(server, 3600);
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "offline");

  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.unban", { name: "ElZorro" })), [
    "command: pardon-ip (IP oculta)",
    "info: Unbanned IP (IP oculta)",
  ]);
  assert.equal((await playerNamed(socketPath, "ElZorro")).ipBan, null);
  server.join("ElZorro");
});

test("banear con el server apagado dice por qué no se pudo, y no cambia nada", async (t) => {
  const { server, socketPath } = await agentWith(t);
  await kickEveryone(server);
  await ask(socketPath, "server.stop");
  wait(server, 3);
  const before = await consoleLines(socketPath);
  for (const withIp of [true, false]) {
    assert.deepEqual(await refused(socketPath, "players.ban", { name: "Cactus_7", withIp, reason: "spam" }), ["invalid_state", "El server está apagado."]);
  }
  assert.deepEqual(await consoleLines(socketPath), before);
  assert.equal((await playerNamed(socketPath, "Cactus_7")).status, "offline");
});

test("si su IP ya estaba baneada por otro ban, banea solo el nombre, y sacarle el ban no libera esa IP", async (t) => {
  const { server, socketPath } = await agentWith(t);
  // Un ban de su IP sin su nombre en el motivo, escrito a mano. Lo mismo pasa si comparte la IP con alguien baneado.
  await exchange(socketPath, "ban-ip ElZorro");
  const other = await playerNamed(socketPath, "ElZorro");
  assert.deepEqual([other.status, other.ipBan], ["offline", "other"]);
  assert.deepEqual(await refused(socketPath, "players.unban", { name: "ElZorro" }), [
    "invalid_state",
    "ElZorro no está baneado. Su IP sí, por otro ban, que desde acá no se saca.",
  ]);

  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.ban", { name: "ElZorro", withIp: true })), [
    "command: ban ElZorro",
    "info: Banned ElZorro: Banned by an operator",
  ]);
  const banned = await playerNamed(socketPath, "ElZorro");
  assert.deepEqual([banned.status, banned.ipBan], ["banned", "other"]);
  assert.deepEqual(await refused(socketPath, "players.ban", { name: "ElZorro", withIp: true }), [
    "invalid_state",
    "ElZorro ya estaba baneado, y su IP también, por otro ban. No se cambió nada.",
  ]);

  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "players.unban", { name: "ElZorro" })), [
    "command: pardon ElZorro",
    "info: Unbanned ElZorro",
  ]);
  const freed = await playerNamed(socketPath, "ElZorro");
  assert.deepEqual([freed.status, freed.ipBan], ["offline", "other"]);
  assert.throws(() => server.join("ElZorro"), /ElZorro no puede entrar/);
});

test("sacar el ban dice por qué no se pudo", async (t) => {
  const { server, socketPath } = await agentWith(t);
  assert.deepEqual(await refused(socketPath, "players.unban", { name: "Cactus_7" }), ["invalid_state", "Cactus_7 no está baneado."]);
  assert.deepEqual(await refused(socketPath, "players.unban", { name: "Nadie" }), ["not_found", "Nadie nunca jugó en este server."]);
  await kickEveryone(server);
  await ask(socketPath, "server.stop");
  wait(server, 3);
  assert.deepEqual(await refused(socketPath, "players.unban", { name: "RompeTodo99" }), ["invalid_state", "El server está apagado."]);
  assert.equal((await playerNamed(socketPath, "RompeTodo99")).status, "banned");
});

test("banear a alguien que ya está baneado explica qué pasó, y no cambia nada", async (t) => {
  const { socketPath } = await agentWith(t);
  await done(socketPath, "players.ban", { name: "ElZorro", withIp: true });
  await done(socketPath, "players.ban", { name: "Lunita22", withIp: false });
  const before = await consoleLines(socketPath);
  assert.deepEqual(await refused(socketPath, "players.ban", { name: "ElZorro", withIp: false, reason: "otra vez" }), [
    "invalid_state",
    "ElZorro ya estaba baneado, también por IP. No se cambió nada.",
  ]);
  assert.deepEqual(await refused(socketPath, "players.ban", { name: "Lunita22", withIp: false }), [
    "invalid_state",
    "Lunita22 ya estaba baneado, solo por el nombre. No se cambió nada.",
  ]);
  // Si pidió también la IP y se conoce, cómo sumarla.
  assert.deepEqual(await refused(socketPath, "players.ban", { name: "Lunita22", withIp: true }), [
    "invalid_state",
    "Lunita22 ya estaba baneado, solo por el nombre. No se cambió nada: para banear también su IP, sacale el ban y volvé a banearlo.",
  ]);
  // De RompeTodo99 no se conoce la IP.
  assert.deepEqual(await refused(socketPath, "players.ban", { name: "RompeTodo99", withIp: true }), [
    "invalid_state",
    "RompeTodo99 ya estaba baneado, solo por el nombre. No se cambió nada.",
  ]);
  assert.deepEqual(await consoleLines(socketPath), before);
  assert.equal((await playerNamed(socketPath, "Lunita22")).ipBan, null);
});

test("echar, banear y sacar el ban solo aceptan nombres de jugador válidos y conocidos: un selector como @a no es un nombre", async (t) => {
  const { socketPath } = await agentWith(t);
  const before = await consoleLines(socketPath);
  for (const action of ["players.kick", "players.ban", "players.unban"]) {
    for (const name of ["@a", "@p", "@e[type=player]", "Mate Amargo", "Mate;stop", "ElZorro\nop ElZorro", "../ops", "", "x".repeat(17), null, undefined]) {
      const message = `"name" no es un nombre de jugador válido.`;
      assert.deepEqual(await refused(socketPath, action, { name }), ["invalid_params", message], `${action} ${JSON.stringify(name)}`);
    }
    assert.equal((await ask(socketPath, action, { name: "Nadie" })).error.code, "not_found", action);
  }
  assert.deepEqual(await consoleLines(socketPath), before);
});

test("el motivo para echar o banear es de una sola línea y tiene un largo máximo", async (t) => {
  const { socketPath } = await agentWith(t);
  const lines = "El motivo tiene varias líneas, y va en una sola.";
  const control = "El motivo tiene caracteres de control, como un tabulador, que la consola no acepta.";
  const broken = "El motivo tiene caracteres invisibles o rotos que la consola no acepta.";
  const selector = "El motivo no puede tener una arroba pegada a una letra, como @a: el juego la cambia por nombres de jugadores.";
  const rejected: [unknown, string][] = [
    ["chau\nstop", lines],
    ["chau\r\nop ElZorro", lines],
    ["chau\u2028stop", lines],
    ["a\tb", control],
    ["\u001b[2J", control],
    ["\u202Eolleh", broken],
    ["\ud800", broken],
    ["chau @a", selector],
    ["mirá @e[type=cow]", selector],
    ["escribime a ana@example.com", selector],
    ["x".repeat(101), "El motivo es demasiado largo: puede tener hasta 100 caracteres y tiene 101."],
    [7, "El motivo tiene que ser texto."],
    [null, "El motivo tiene que ser texto."],
  ];
  const before = await consoleLines(socketPath);
  for (const [action, params] of [["players.kick", { name: "ElZorro" }], ["players.ban", { name: "ElZorro", withIp: true }]] as const) {
    for (const [reason, message] of rejected) {
      assert.deepEqual(await refused(socketPath, action, { ...params, reason }), ["invalid_params", message], `${action} ${JSON.stringify(reason)}`);
    }
  }
  assert.deepEqual(await consoleLines(socketPath), before);
  assert.equal((await playerNamed(socketPath, "ElZorro")).status, "online");

  // El largo justo sirve, y los espacios de las puntas no cuentan. El nombre que se suma al de la IP tampoco.
  await done(socketPath, "players.kick", { name: "ElZorro", reason: ` ${"x".repeat(100)} ` });
  await done(socketPath, "players.ban", { name: "Lunita22", withIp: true, reason: "y".repeat(100) });
  assert.ok((await consoleTexts(socketPath)).includes(`Banned IP (IP oculta): Lunita22: ${"y".repeat(100)}`));
});

const whitelistOf = async (socketPath: string) => (await ask(socketPath, "whitelist.get")).data;

test("la lista blanca se cambia escribiendo en la consola, y acepta a alguien que todavía no jugó", async (t) => {
  const { socketPath } = await agentWith(t);
  assert.deepEqual(await whitelistOf(socketPath), { enabled: false, names: [] });
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "whitelist.add", { name: "MateAmargo" })), [
    "command: whitelist add MateAmargo",
    "info: Added MateAmargo to the whitelist",
  ]);
  // Nunca entró: sirve cualquier nombre válido.
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "whitelist.add", { name: "Nuevo_22" })), [
    "command: whitelist add Nuevo_22",
    "info: Added Nuevo_22 to the whitelist",
  ]);
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "whitelist.enable", {})), [
    "command: whitelist on",
    "info: Whitelist is now turned on",
  ]);
  assert.deepEqual(await whitelistOf(socketPath), { enabled: true, names: ["MateAmargo", "Nuevo_22"] });
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "whitelist.remove", { name: "Nuevo_22" })), [
    "command: whitelist remove Nuevo_22",
    "info: Removed Nuevo_22 from the whitelist",
  ]);
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "whitelist.disable", {})), [
    "command: whitelist off",
    "info: Whitelist is now turned off",
  ]);
  assert.deepEqual(await whitelistOf(socketPath), { enabled: false, names: ["MateAmargo"] });
});

test("vacía, prenderla pide confirmación; confirmada, no echa a los que juegan, pero al salir no pueden volver", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const before = await consoleLines(socketPath);
  for (const params of [{}, { confirmed: false }]) {
    assert.deepEqual(await refused(socketPath, "whitelist.enable", params), ["needs_confirmation", "La lista blanca está vacía: si la prendés así, no entra nadie."]);
  }
  assert.deepEqual(await consoleLines(socketPath), before);
  assert.deepEqual(await whitelistOf(socketPath), { enabled: false, names: [] });

  await done(socketPath, "whitelist.enable", { confirmed: true });
  assert.deepEqual(await whitelistOf(socketPath), { enabled: true, names: [] });
  const online = async () => (await ask(socketPath, "players.list")).data.filter((player: any) => player.status === "online").map(({ name }: any) => name);
  assert.deepEqual(await online(), ["MateAmargo", "Lunita22", "ElZorro"]);
  await done(socketPath, "players.kick", { name: "ElZorro" });
  assert.throws(() => server.join("ElZorro"), /ElZorro no puede entrar/);
  // Solos tampoco entran.
  wait(server, 3600);
  assert.ok((await online()).every((name: string) => ["MateAmargo", "Lunita22"].includes(name)));

  // Sacar a alguien de la lista vacía, o apagarla, no pide confirmación.
  assert.deepEqual(await refused(socketPath, "whitelist.remove", { name: "ElZorro" }), ["invalid_state", "ElZorro no está en la lista blanca."]);
  await done(socketPath, "whitelist.add", { name: "ElZorro" });
  server.join("ElZorro");
  await done(socketPath, "whitelist.disable", {});
  server.join("Cactus_7");
});

test("agregar a alguien que ya está, sacar a quien no está o repetir prender y apagar explica qué pasó, y no cambia nada", async (t) => {
  const { socketPath } = await agentWith(t);
  await done(socketPath, "whitelist.add", { name: "MateAmargo" });
  await done(socketPath, "whitelist.add", { name: "Nuevo_22" });
  const before = await consoleLines(socketPath);
  // Las mayúsculas no cuentan: el mensaje dice el nombre como está en la lista.
  for (const name of ["MateAmargo", "mateamargo", "MATEAMARGO"]) {
    assert.deepEqual(await refused(socketPath, "whitelist.add", { name }), ["invalid_state", "MateAmargo ya está en la lista blanca."], name);
  }
  assert.deepEqual(await refused(socketPath, "whitelist.add", { name: "nuevo_22" }), ["invalid_state", "Nuevo_22 ya está en la lista blanca."]);
  for (const name of ["Cactus_7", "Nadie"]) {
    assert.deepEqual(await refused(socketPath, "whitelist.remove", { name }), ["invalid_state", `${name} no está en la lista blanca.`], name);
  }
  assert.deepEqual(await refused(socketPath, "whitelist.disable", {}), ["invalid_state", "La lista blanca ya está apagada."]);
  assert.deepEqual(await consoleLines(socketPath), before);
  assert.deepEqual(await whitelistOf(socketPath), { enabled: false, names: ["MateAmargo", "Nuevo_22"] });

  await done(socketPath, "whitelist.enable", {});
  const enabled = await consoleLines(socketPath);
  for (const params of [{}, { confirmed: true }]) {
    assert.deepEqual(await refused(socketPath, "whitelist.enable", params), ["invalid_state", "La lista blanca ya está prendida."]);
  }
  assert.deepEqual(await consoleLines(socketPath), enabled);

  // Sacar con otras mayúsculas saca el que está.
  assert.deepEqual(await consoleDuring(socketPath, () => done(socketPath, "whitelist.remove", { name: "mateamargo" })), [
    "command: whitelist remove MateAmargo",
    "info: Removed MateAmargo from the whitelist",
  ]);
  // Ya prendida y vacía, sigue diciendo que ya está prendida.
  await done(socketPath, "whitelist.remove", { name: "Nuevo_22" });
  assert.deepEqual(await refused(socketPath, "whitelist.enable", {}), ["invalid_state", "La lista blanca ya está prendida."]);
  assert.deepEqual(await whitelistOf(socketPath), { enabled: true, names: [] });
});

test("la lista blanca solo acepta nombres de jugador válidos: un selector como @a no es un nombre", async (t) => {
  const { socketPath } = await agentWith(t);
  await done(socketPath, "whitelist.add", { name: "MateAmargo" });
  const before = await consoleLines(socketPath);
  for (const action of ["whitelist.add", "whitelist.remove"]) {
    for (const name of ["@a", "@p", "@e[type=player]", "Mate Amargo", " MateAmargo", "Mate;stop", "MateAmargo\nop MateAmargo", "../ops", "Ñandú", "", "x".repeat(17), 7, null, undefined]) {
      assert.deepEqual(await refused(socketPath, action, { name }), ["invalid_params", `"name" no es un nombre de jugador válido.`], `${action} ${JSON.stringify(name)}`);
    }
  }
  assert.deepEqual(await refused(socketPath, "whitelist.enable", { confirmed: "sí" }), ["invalid_params", `"confirmed" tiene que ser sí o no.`]);
  assert.deepEqual(await refused(socketPath, "whitelist.disable", { name: "MateAmargo" }), ["invalid_params", "Hay un parámetro que esta acción no acepta."]);
  assert.deepEqual(await consoleLines(socketPath), before);
  assert.deepEqual(await whitelistOf(socketPath), { enabled: false, names: ["MateAmargo"] });
  // El largo justo sirve.
  await done(socketPath, "whitelist.add", { name: "x".repeat(16) });
});

test("con el server apagado la lista blanca se ve, pero no se cambia", async (t) => {
  const { server, socketPath } = await agentWith(t);
  await done(socketPath, "whitelist.add", { name: "MateAmargo" });
  await kickEveryone(server);
  await ask(socketPath, "server.stop");
  wait(server, 3);
  const before = await consoleLines(socketPath);
  for (const [action, params] of [["whitelist.add", { name: "Lunita22" }], ["whitelist.remove", { name: "MateAmargo" }], ["whitelist.enable", {}]] as const) {
    assert.deepEqual(await refused(socketPath, action, params), ["invalid_state", "El server está apagado."], action);
  }
  assert.deepEqual(await consoleLines(socketPath), before);
  assert.deepEqual(await whitelistOf(socketPath), { enabled: false, names: ["MateAmargo"] });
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
  return { until, events };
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

test("avisa en vivo cada cambio de la lista blanca, con los botones o desde la consola", async (t) => {
  const { socketPath } = await agentWith(t);
  const { until, events } = await subscribe(t, socketPath);
  const changes = () => events.filter((event) => event.type === "whitelist").map(({ whitelist }) => whitelist);
  await done(socketPath, "whitelist.add", { name: "MateAmargo" });
  await ask(socketPath, "console.send", { command: "whitelist add Nuevo_22" });
  await done(socketPath, "whitelist.enable", {});
  await done(socketPath, "whitelist.remove", { name: "Nuevo_22" });
  await ask(socketPath, "console.send", { command: "whitelist off" });
  await until("whitelist", ({ whitelist }) => !whitelist.enabled && whitelist.names.length === 1);
  assert.deepEqual(changes(), [
    { enabled: false, names: ["MateAmargo"] },
    { enabled: false, names: ["MateAmargo", "Nuevo_22"] },
    { enabled: true, names: ["MateAmargo", "Nuevo_22"] },
    { enabled: true, names: ["MateAmargo"] },
    { enabled: false, names: ["MateAmargo"] },
  ]);
  // Lo que no cambia nada no se avisa: el aviso siguiente es el del próximo cambio.
  await ask(socketPath, "console.send", { command: "whitelist add MateAmargo" });
  await ask(socketPath, "whitelist.disable");
  await done(socketPath, "whitelist.add", { name: "Lunita22" });
  await until("whitelist", ({ whitelist }) => whitelist.names.includes("Lunita22"));
  assert.deepEqual(changes().slice(5), [{ enabled: false, names: ["MateAmargo", "Lunita22"] }]);
});

const MIN = 60_000;
const HOUR = 60 * MIN;

function assertPossible(sample: MetricsSample) {
  assert.ok(sample.tps! >= 0 && sample.tps! <= 20);
  assert.ok(sample.memoryMb > 0 && sample.memoryMb <= 4096);
  assert.ok(sample.cpuPercent >= 0 && sample.cpuPercent <= 100);
  assert.ok(Number.isInteger(sample.players) && sample.players >= 0);
}

test("da las muestras de la última hora", async (t) => {
  const now = Date.UTC(2026, 0, 31, 12);
  const { socketPath } = await agentWith(t, new SimulatedServer({ seed: 1, now }));
  const { data } = await ask(socketPath, "metrics.recent");
  assert.ok(data.length >= 100 && data.length <= 140, `${data.length} muestras`);
  assert.deepEqual([data[0].at, data.at(-1).at], [now - HOUR, now]);
  data.forEach(assertPossible);

  // El historial cuenta lo mismo de esa hora.
  const { points } = (await ask(socketPath, "metrics.history", { range: "24h" })).data as UsageHistory;
  const from = now - 55 * MIN;
  const highest = (samples: MetricsSample[]) => Math.max(...samples.filter(({ at }) => at >= from && at < now).map(({ memoryMb }) => memoryMb));
  assert.equal(highest(points), highest(data));
});

/** Los ratos sin datos entre los puntos de un historial. */
const holes = ({ points }: UsageHistory) => points.slice(1).flatMap(({ at }, i) => {
  const end = points[i]!.at + points[i]!.span;
  return at > end ? [{ from: end, to: at }] : [];
});

test("da el historial de uso de cada período, con un rato apagado", async (t) => {
  const now = Date.UTC(2026, 0, 31, 12, 0, 40);
  const { server, socketPath } = await agentWith(t, new SimulatedServer({ seed: 1, now }));
  const history = async (range: string) => (await ask(socketPath, "metrics.history", { range })).data as UsageHistory;
  const { since: startedAt } = await server.status();
  for (const [range, length] of Object.entries({ "24h": 24 * HOUR, "7d": 7 * 24 * HOUR, "30d": 30 * 24 * HOUR })) {
    const data = await history(range);
    assert.deepEqual([data.range, data.from, data.to], [range, now - length, now]);
    // Hay historial de todo el período.
    assert.ok(data.since! <= data.from);
    assert.ok(data.points[0]!.at - data.from < MIN);
    assert.ok(data.points.length >= 100 && data.points.length <= 400, `${range}: ${data.points.length} puntos`);
    data.points.forEach(assertPossible);
    // Estuvo apagado hasta que se prendió: el Inicio dice lo mismo.
    const last = holes(data).at(-1)!;
    assert.ok(Math.abs(last.to - startedAt) < MIN && last.to - last.from >= HOUR, range);
  }
  // En el período más largo se ve otro, más grande.
  assert.ok(holes(await history("30d")).some(({ from, to }) => to - from > 10 * HOUR));

  // Lo mismo pedido dos veces da lo mismo.
  assert.deepEqual(await history("7d"), await history("7d"));
  for (const range of ["1h", "1y", "", null, 24, undefined]) {
    assert.equal((await ask(socketPath, "metrics.history", { range })).error.code, "invalid_params", String(range));
  }
});

test("el historial simulado sigue con lo que va pasando: si se apaga, queda un hueco", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const day = async () => (await ask(socketPath, "metrics.history", { range: "24h" })).data as UsageHistory;
  const before = holes(await day()).length;
  server.join("Cactus_7");
  wait(server, 120);
  await ask(socketPath, "server.stop");
  wait(server, 13);
  const { since: off } = await server.status();
  wait(server, 600);
  await ask(socketPath, "server.start");
  wait(server, 6);
  const { since: on } = await server.status();
  wait(server, 120);
  const after = holes(await day());
  assert.equal(after.length, before + 1);
  const { from, to } = after.at(-1)!;
  assert.ok(Math.abs(from - off) <= MIN && Math.abs(to - on) <= MIN, `${from - off} ${to - on}`);
});

test("la bitácora simulada tiene 30 días que cierran con lo demás", async (t) => {
  const now = Date.UTC(2026, 0, 31, 12, 0, 40);
  const { server, socketPath } = await agentWith(t, new SimulatedServer({ seed: 1, now }));
  const items: ActivityItem[] = [];
  for (let more = true; more; ) {
    const { data } = await ask(socketPath, "activity.page", items[0] && { before: items[0].id });
    items.unshift(...data.items);
    more = data.more;
  }
  assert.ok(items.length > 100 && items[0]!.at > now - 30 * 24 * HOUR && items[0]!.at < now - 28 * 24 * HOUR, `${items.length} desde ${items[0]!.at}`);
  items.reduce((previous, item) => (assert.ok(item.at >= previous.at), item));
  // Estuvo apagado cuando los gráficos muestran un hueco, y ahí no juega nadie.
  const off = holes((await ask(socketPath, "metrics.history", { range: "30d" })).data);
  const stops = items.filter(({ kind }) => kind === "stopped");
  assert.equal(stops.length, off.length);
  for (const [i, { from, to }] of off.entries()) {
    assert.ok(Math.abs(stops[i]!.at - from) <= MIN);
    assert.ok(items.every(({ at, player }) => !player || at < from || at >= to));
  }
  assert.ok(items.some(({ kind }) => kind === "crashed"));
  // Cada uno entra y sale, una vez cada una, y termina como lo muestra Jugadores.
  for (const { name, status, since } of await server.players()) {
    const own = items.filter(({ player, by }) => player === name && !by);
    own.forEach(({ kind }, i) => assert.equal(kind, i % 2 ? "leave" : "join", name));
    assert.deepEqual([own.at(-1)!.kind, own.at(-1)!.at], [status === "online" ? "join" : "leave", since], name);
  }
});

test("el server simulado inventa trampas que cierran con la bitácora", async (t) => {
  const { socketPath } = await agentWith(t);
  const all = async <T extends { id: number }>(action: string) => {
    const items: T[] = [];
    for (let more = true; more; ) {
      const { data } = await ask(socketPath, action, items[0] && { before: items[0].id });
      items.unshift(...data.items);
      more = data.more;
    }
    return items;
  };
  const cheats = await all<Cheat>("cheats.page");
  const activity = await all<ActivityItem>("activity.page");
  // Más de lo que entra en una página, y algunas de antes de lo que guarda la bitácora.
  assert.ok(cheats.length > 50 && cheats[0]!.at < activity[0]!.at, `${cheats.length}`);
  cheats.reduce((previous, cheat) => (assert.ok(cheat.at >= previous.at), cheat));
  for (const { player, at } of cheats) {
    if (at < activity[0]!.at) continue;
    assert.equal(activity.findLast((item) => item.player === player && item.at <= at)?.kind, "join", `${player} estaba jugando`);
  }
  // Termina con alguien en creativo.
  const last = cheats.findLast(({ kind }) => kind === "mode")!;
  assert.ok(last.kind === "mode" && last.mode === "creative");
  assert.ok(cheats.some(({ kind }) => kind === "take"));
  const { data: players } = await ask(socketPath, "players.list");
  assert.deepEqual(players.filter(({ creative }: any) => creative).map(({ name }: any) => name), [last.player]);
});

test("en el server simulado, cambiar de modo es una trampa, y se acuerda si sale y vuelve", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const before = (await ask(socketPath, "cheats.list")).data.at(-1).id;
  const news = async () => (await ask(socketPath, "cheats.list")).data.filter(({ id, kind }: any) => id > before && kind === "mode").map(({ id, at, ...cheat }: any) => cheat);
  await ask(socketPath, "console.send", { command: "gamemode creative MateAmargo" });
  await ask(socketPath, "console.send", { command: "gamemode creative MateAmargo" });
  const from = { console: true, typed: "gamemode creative MateAmargo", by: "MateAmargo" };
  assert.deepEqual(await news(), [{ player: "MateAmargo", kind: "mode", mode: "creative", ...from }]);
  wait(server, 5);
  await server.kick("MateAmargo");
  server.join("MateAmargo");
  wait(server, 2);
  await ask(socketPath, "console.send", { command: "gamemode survival MateAmargo" });
  const [, joined, back] = (await news()).filter(({ player }: any) => player === "MateAmargo");
  assert.deepEqual(joined, { player: "MateAmargo", kind: "mode", mode: "creative", joined: true });
  assert.ok(back.mode === "survival" && back.from === "creative" && back.seconds === 7);
  await ask(socketPath, "console.send", { command: "gamemode adventure MateAmargo" });
  assert.equal((await news()).at(-1).mode, "survival", "de supervivencia a aventura no es trampa");
});

test("en el server simulado, dar o sacar op queda anotado con quién fue", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const ops = async () => (await ask(socketPath, "cheats.page", { kind: "commands" })).data.items.filter(({ kind }: any) => kind === "op").map(({ id, at, kind, ...cheat }: any) => cheat);
  assert.deepEqual(await ops(), [{ player: "MateAmargo", given: true, console: true }, { player: "MateAmargo", given: true, to: "Lunita22" }]);
  await ask(socketPath, "console.send", { command: "deop Lunita22" }, "TintaRoja");
  server.setOp("ElZorro", true, "MateAmargo");
  server.setOp("ElZorro", true, "MateAmargo");
  assert.deepEqual((await ops()).slice(2), [{ player: "Lunita22", given: false, console: true, typed: "deop Lunita22", by: "TintaRoja" }, { player: "MateAmargo", given: true, to: "ElZorro" }]);
  server.losePlugin("not_loaded");
  server.setOp("ElZorro", false, "MateAmargo");
  assert.equal((await ops()).length, 4);
});

test("en el server simulado, solo los que tienen op usan comandos de trampa", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const commands = async () => (await ask(socketPath, "cheats.page", { kind: "commands" })).data.items.filter(({ kind }: any) => kind === "command");
  const before = await commands();
  assert.ok(before.length > 0);
  assert.ok(before.every(({ player }: any) => ["MateAmargo", "Lunita22"].includes(player)));
  server.useCommand("MateAmargo", { command: "give", args: "@s golden_apple 3" });
  server.useCommand("ElZorro", { command: "fly", args: "" });
  server.useCommand("Cactus_7", { command: "fly", args: "" });
  const [{ id, at, ...cheat }, ...others] = (await commands()).slice(before.length);
  assert.deepEqual([cheat, others], [{ player: "MateAmargo", kind: "command", command: "give", args: "@s golden_apple 3" }, []]);
});

test("en el server simulado, lo que se da desde la consola queda anotado con la cuenta, y una sola vez", async (t) => {
  const { server, socketPath } = await agentWith(t);
  const last = async () => (await ask(socketPath, "cheats.list")).data.at(-1).id;
  const before = await last();
  await ask(socketPath, "console.send", { command: "/give ElZorro oak_log 32" }, "TintaRoja");
  const news = (await ask(socketPath, "cheats.list")).data.filter(({ id }: any) => id > before).map(({ id, at, ...cheat }: any) => cheat);
  assert.deepEqual(news, [{ kind: "command", command: "give", args: "ElZorro oak_log 32", console: true, typed: "give ElZorro oak_log 32", by: "TintaRoja" }]);
  server.losePlugin("not_loaded");
  await ask(socketPath, "console.send", { command: "give ElZorro oak_log 32" });
  assert.equal(await last(), before + 1, "sin el plugin no se anota");
});

test("lleva la bitácora, sin el chat", async (t) => {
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
  const news = (await list()).filter(({ id }) => id > before.at(-1)!.id);
  assert.deepEqual(news.slice(0, 2).map(({ kind, player }) => [kind, player]), [["join", "Cactus_7"], ["leave", "ElZorro"]]);
  assert.deepEqual(news.map(({ kind }) => kind).filter((kind) => kind !== "join" && kind !== "leave"), ["kick", "crashed", "started", "stop", "stopped", "start", "start_failed"]);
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
  const { data: samples } = await ask(socketPath, "metrics.recent");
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

test("una respuesta grande llega entera, y a quien no lee los avisos se lo corta", async (t) => {
  const server = new SimulatedServer({ seed: 1 });
  const long = Array.from({ length: 600 }, (_, id) => ({ id, at: 0, kind: "info", text: "x".repeat(10_000) }) as const);
  server.consoleHistory = async () => [...long];
  const { socketPath } = await agentWith(t, server);
  assert.equal((await ask(socketPath, "console.history")).data.length, long.length);

  let listener: ((event: ServerEvent) => void) | undefined;
  server.subscribe = (added) => {
    listener = added;
    return () => (listener = undefined);
  };
  const socket = connect(socketPath);
  t.after(() => socket.destroy());
  socket.write(JSON.stringify({ id: 1, action: "events.subscribe" }) + "\n");
  await once(socket, "readable");
  // Desde acá no lee más.
  for (let i = 0; i < 2000 && listener; i++) {
    listener({ type: "console", line: long[0]! });
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(listener, undefined);
});
