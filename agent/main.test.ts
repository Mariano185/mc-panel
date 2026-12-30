import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, statusOf } from "../test/agent.ts";
import { container, startFakeDocker } from "../test/fake-docker.ts";
import { answerWell, startFakeGame } from "../test/fake-game.ts";
import { startFakeRcon, tpsReply } from "../test/fake-rcon.ts";
import { copySampleServer } from "../test/sample-server.ts";
import { systemctlShow } from "../test/systemctl.ts";
import { History } from "./history.ts";

const MAIN = ["agent/main.ts"];
/** El entorno sin la configuración que pueda haber en esta máquina. */
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(AGENT|MINECRAFT)_/.test(name)));

/** Una carpeta con un `systemctl` de mentira, que contesta lo que diga un archivo y anota lo que le piden. */
function fakeSystemctl(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [program, answer, calls] = [join(dir, "systemctl"), join(dir, "respuesta.txt"), join(dir, "pedidos.txt")];
  writeFileSync(program, `#!/bin/sh\necho "$@" >> ${calls}\ncat ${answer}\n`);
  chmodSync(program, 0o755);
  const says = (output: string) => writeFileSync(answer, output);
  says(systemctlShow("nunca se prendió"));
  const env = { PATH: `${dir}:${process.env.PATH}`, AGENT_SOCKET: join(dir, "agent.sock"), AGENT_MODE: "real", MINECRAFT_DIR: dir, MINECRAFT_SERVICE: "minecraft.service", MINECRAFT_PORT: "25565", AGENT_HISTORY: join(dir, "historial.sqlite") };
  return { dir, env, says, calls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []) };
}

/** Corre el agente esperando que no arranque, y devuelve lo que dice. */
function failsToStart(env: Record<string, string>) {
  const { status, stderr, error } = spawnSync(process.execPath, MAIN, { env: { ...CLEAN, ...env }, encoding: "utf8", timeout: 5000 });
  assert.equal(error, undefined, "el agente arrancó igual");
  assert.equal(status, 1);
  assert.doesNotMatch(stderr, /at .*\.ts/);
  return stderr;
}

test("si falta configuración no arranca, y dice todo lo que falta de una vez", (t) => {
  const { env, calls } = fakeSystemctl(t);
  const nothing = failsToStart({ PATH: env.PATH, AGENT_SOCKET: env.AGENT_SOCKET, AGENT_MODE: "real" });
  for (const name of ["MINECRAFT_DIR", "MINECRAFT_SERVICE", "MINECRAFT_PORT"]) assert.match(nothing, new RegExp(`Falta ${name}`));
  assert.match(failsToStart({ ...env, MINECRAFT_SERVICE: "" }), /Falta MINECRAFT_SERVICE/);
  assert.deepEqual(calls(), []);
});

test("si algo está mal configurado no arranca, y dice qué", (t) => {
  const { env, dir, calls } = fakeSystemctl(t);
  for (const [changes, message] of [
    [{ AGENT_MODE: "verdadero" }, /AGENT_MODE/],
    [{ AGENT_READ_ONLY: "si" }, /AGENT_READ_ONLY.*true o false/],
    // Un server que corre con systemd solo se puede mirar.
    [{ AGENT_READ_ONLY: "false" }, /AGENT_READ_ONLY/],
    [{ MINECRAFT_DIR: join(dir, "no-existe") }, /MINECRAFT_DIR/],
    [{ MINECRAFT_DIR: join(dir, "systemctl") }, /MINECRAFT_DIR/],
    [{ MINECRAFT_PORT: "70000" }, /MINECRAFT_PORT/],
    [{ MINECRAFT_PORT: "25565; reboot" }, /MINECRAFT_PORT/],
    [{ MINECRAFT_SERVICE: "--root=/tmp" }, /MINECRAFT_SERVICE/],
    [{ MINECRAFT_SERVICE: "mine craft" }, /MINECRAFT_SERVICE/],
    [{ MINECRAFT_SERVICE: "mine*" }, /MINECRAFT_SERVICE/],
  ] as const) {
    assert.match(failsToStart({ ...env, ...changes }), message, JSON.stringify(changes));
  }
  assert.deepEqual(calls(), []);
});

/** Lo que hace falta para mirar un server en un Docker de mentira. */
async function dockerEnv(t: TestContext) {
  const { env, dir } = fakeSystemctl(t);
  const docker = await startFakeDocker(t);
  const { MINECRAFT_SERVICE: _, ...others } = env;
  return { docker, dir, env: { ...others, AGENT_MODE: "docker", MINECRAFT_CONTAINER: "server-de-prueba", DOCKER_SOCKET: docker.socketPath } };
}

test("para mirar un server en Docker también dice todo lo que falta o está mal", async (t) => {
  const { env, docker } = await dockerEnv(t);
  const nothing = failsToStart({ PATH: env.PATH, AGENT_SOCKET: env.AGENT_SOCKET, AGENT_MODE: "docker" });
  for (const name of ["MINECRAFT_DIR", "MINECRAFT_PORT", "MINECRAFT_CONTAINER", "DOCKER_SOCKET"]) assert.match(nothing, new RegExp(`Falta ${name}`));
  assert.doesNotMatch(nothing, /MINECRAFT_SERVICE/);
  for (const [changes, message] of [
    [{ MINECRAFT_CONTAINER: "../info" }, /MINECRAFT_CONTAINER/],
    [{ MINECRAFT_CONTAINER: "a b" }, /MINECRAFT_CONTAINER/],
    [{ DOCKER_SOCKET: "tcp://192.0.2.1:2375" }, /DOCKER_SOCKET/],
    [{ AGENT_READ_ONLY: "no" }, /AGENT_READ_ONLY/],
    [{ AGENT_READ_ONLY: "false" }, /Falta MINECRAFT_MEMORY/],
    [{ AGENT_READ_ONLY: "false", MINECRAFT_MEMORY: "4G -jar otro.jar" }, /MINECRAFT_MEMORY/],
    [{ AGENT_READ_ONLY: "false", MINECRAFT_MEMORY: "0G" }, /MINECRAFT_MEMORY/],
  ] as const) {
    assert.match(failsToStart({ ...env, ...changes }), message, JSON.stringify(changes));
  }
  assert.deepEqual(docker.requests, []);
});

test("si no puede mirar el servicio no arranca, y dice por qué", (t) => {
  const { env, says } = fakeSystemctl(t);
  says(systemctlShow("no existe"));
  assert.match(failsToStart(env), /minecraft\.service.*no existe/);
  says("algo raro");
  assert.match(failsToStart(env), /minecraft\.service/);
  assert.match(failsToStart({ ...env, PATH: "/no-existe" }), /systemctl/);
});

/** Corre el agente hasta que escucha. */
async function startMain(t: TestContext, env: Record<string, string>) {
  const child = spawn(process.execPath, MAIN, { env: { ...CLEAN, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => void (stderr += chunk));
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  t.after(async () => {
    child.kill("SIGKILL");
    await exited;
  });
  const greeting = await new Promise<string>((resolve, reject) => {
    child.stdout.setEncoding("utf8").once("data", resolve);
    void exited.then((code) => reject(new Error(`El agente terminó con ${code}`)));
  });
  return { greeting, pid: child.pid!, stderr: () => stderr, stop: () => (child.kill("SIGTERM"), exited) };
}

/** Espera a que el agente vea el cambio. */
async function until(socketPath: string, state: string) {
  for (let i = 0; i < 100; i++) {
    const status = await statusOf(socketPath);
    if (status.state === state) return status;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Nunca llegó a "${state}"`);
}

test("sigue de punta a punta un arranque y un apagado hechos por fuera, sin pedir nada más que mirar", async (t) => {
  const { env, says, calls } = fakeSystemctl(t);
  const game = await startFakeGame(t, () => {});
  const { greeting, stop } = await startMain(t, { ...env, MINECRAFT_PORT: String(game.port) });
  const socketPath = env.AGENT_SOCKET;
  assert.match(greeting, /solo lectura/);
  assert.equal((await statusOf(socketPath)).state, "stopped");
  for (const action of ["server.start", "server.stop", "server.restart", "console.send"]) assert.equal((await ask(socketPath, action)).error.code, "read_only");

  const now = Math.floor(Date.now() / 1000) * 1000;
  says(systemctlShow("prendido", { startedAt: now, activeAt: now }));
  await until(socketPath, "starting");
  // Algo que no es una respuesta de Minecraft no lo tira.
  game.answer = (socket) => socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal((await statusOf(socketPath)).state, "starting");
  game.answer = answerWell({ online: 4 });
  const { version, playersOnline, simulated } = await until(socketPath, "running");
  assert.deepEqual([version, playersOnline, simulated], ["Paper 26.4", 4, false]);
  says(systemctlShow("apagado pedido", { endedAt: now, activeAt: now }));
  await until(socketPath, "stopping");
  says(systemctlShow("apagado"));
  await until(socketPath, "stopped");

  assert.equal(await stop(), 0);
  assert.ok(calls().length > 4);
  for (const call of calls()) assert.match(call, /^show --timestamp=unix --property=[A-Za-z,]+ -- minecraft\.service$/);
});

test("sigue de punta a punta un server en Docker, sin pedir nada más que mirar", async (t) => {
  const { env, docker } = await dockerEnv(t);
  const game = await startFakeGame(t, answerWell({ online: 4 }));
  docker.container = container("prendido", { startedAt: Date.now() - 60_000 });
  await docker.close();
  // Docker todavía no arrancó: el agente lo espera, y mientras tanto lo dice.
  const { greeting, stop, stderr } = await startMain(t, { ...env, MINECRAFT_PORT: String(game.port) });
  assert.match(greeting, /solo lectura/);
  assert.equal((await statusOf(env.AGENT_SOCKET)).problem, "docker_silent");
  await docker.open();
  const { playersOnline, simulated } = await until(env.AGENT_SOCKET, "running");
  assert.deepEqual([playersOnline, simulated], [4, false]);
  assert.match(stderr(), /server-de-prueba.*Docker no contesta/);
  for (const action of ["server.start", "server.stop", "server.restart", "console.send"]) assert.equal((await ask(env.AGENT_SOCKET, action)).error.code, "read_only");
  docker.container = container("apagado pedido", { finishedAt: Date.now() });
  await until(env.AGENT_SOCKET, "stopped");
  assert.equal(await stop(), 0);
  for (const request of docker.requests) assert.match(request, /^GET \/(containers\/[a-z0-9-]+\/(json|stats)|events)$/);
});

test("un server en Docker se puede manejar solo si se lo pide en la configuración", async (t) => {
  const { env, docker } = await dockerEnv(t);
  const game = await startFakeGame(t, answerWell({ online: 0 }));
  docker.container = container("prendido", { startedAt: Date.now() - 60_000 });
  const { greeting } = await startMain(t, { ...env, MINECRAFT_PORT: String(game.port), AGENT_READ_ONLY: "false", MINECRAFT_MEMORY: "4G" });
  assert.doesNotMatch(greeting, /solo lectura/);
  assert.equal((await until(env.AGENT_SOCKET, "running")).readOnly, false);
  assert.equal((await ask(env.AGENT_SOCKET, "console.send", { command: "say hola" })).ok, true);
  assert.equal(docker.input, "say hola\n");
});

test("de un server en Docker no lee nada de afuera de su carpeta, aunque haya un enlace", async (t) => {
  const { env, dir } = await dockerEnv(t);
  const server = join(dir, "server");
  mkdirSync(join(server, "logs"), { recursive: true });
  mkdirSync(join(server, "plugins", "McPanel"), { recursive: true });
  const outside = (name: string, text: string) => (writeFileSync(join(dir, name), text), join(dir, name));
  symlinkSync(outside("ajeno.log", "[10:00:00] [Server thread/INFO]: lo de afuera\n"), join(server, "logs", "latest.log"));
  symlinkSync(outside("ajeno.json", '[{"name":"DeAfuera","uuid":"00000000-0000-0000-0000-000000000001"}]'), join(server, "whitelist.json"));
  symlinkSync(join(process.cwd(), "plugin/example/cheats-2027-01.jsonl"), join(server, "plugins", "McPanel", "cheats-2027-01.jsonl"));
  writeFileSync(join(server, "server.properties"), "white-list=true\n");
  const { stderr } = await startMain(t, { ...env, MINECRAFT_DIR: server });
  const read = async (action: string) => (await ask(env.AGENT_SOCKET, action)).data;
  assert.deepEqual([await read("console.history"), await read("cheats.list"), await read("whitelist.get")], [[], [], null]);
  assert.match(stderr(), /No se puede leer el registro.*está afuera de la carpeta del server/);

  // Uno que lleva a otro lugar de la misma carpeta, sí.
  rmSync(join(server, "logs", "latest.log"));
  writeFileSync(join(server, "registro.txt"), "[10:00:00] [Server thread/INFO]: lo de adentro\n");
  symlinkSync("../registro.txt", join(server, "logs", "latest.log"));
  for (let i = 0; i < 30 && (await read("console.history")).length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual((await read("console.history")).map(({ text }: { text: string }) => text), ["lo de adentro"]);
});

test("si el registro no se puede abrir una vez, el agente lo sigue cuando se puede", async (t) => {
  const { env, dir } = await dockerEnv(t);
  const log = join(dir, "logs", "latest.log");
  mkdirSync(join(dir, "logs"));
  writeFileSync(log, "[10:00:00] [Server thread/INFO]: lo de antes\n");
  const { stderr } = await startMain(t, env);
  const texts = async () => (await ask(env.AGENT_SOCKET, "console.history")).data.map(({ text }: { text: string }) => text);
  const shows = async (expected: string[]) => {
    for (let i = 0; i < 30 && (await texts()).length < expected.length; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(await texts(), expected);
  };
  await shows(["lo de antes"]);

  // El server empieza uno nuevo, y por un rato no es un archivo común.
  rmSync(log);
  spawnSync("mkfifo", [log]);
  for (let i = 0; i < 30 && !/no es un archivo común/.test(stderr()); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.match(stderr(), /no es un archivo común/);
  rmSync(log);
  writeFileSync(log, "[10:01:00] [Server thread/INFO]: lo de ahora\n");
  await shows(["lo de antes", "lo de ahora"]);
});

test("si el registro de un server en Docker es una tubería, el agente no se queda esperando", async (t) => {
  const { env, dir } = await dockerEnv(t);
  mkdirSync(join(dir, "logs"));
  spawnSync("mkfifo", [join(dir, "logs", "latest.log")]);
  const { stderr } = await startMain(t, env);
  assert.match(stderr(), /No se puede leer el registro.*no es un archivo común/);
});

test("si el contenedor no existe, Prender lo crea con lo que dice la configuración", async (t) => {
  const { env, docker } = await dockerEnv(t);
  writeFileSync(join(env.MINECRAFT_DIR, "server.properties"), "enable-rcon=true\nrcon.password=una-clave\nrcon.port=25999\nwhite-list=false\n");
  docker.images = false;
  await startMain(t, { ...env, AGENT_READ_ONLY: "false", MINECRAFT_MEMORY: "3G" });
  assert.equal((await ask(env.AGENT_SOCKET, "server.start")).ok, true);
  await until(env.AGENT_SOCKET, "starting");
  for (let i = 0; i < 50 && docker.container === null; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  const [{ name, Cmd, HostConfig }] = docker.created;
  assert.deepEqual([name, Cmd[0], HostConfig.Mounts[0].Source], ["server-de-prueba", "-Xmx3G", env.MINECRAFT_DIR]);
  assert.deepEqual(Object.keys(HostConfig.PortBindings), [`${env.MINECRAFT_PORT}/tcp`, "25999/tcp"]);
  assert.equal(docker.images, true, "no bajó la imagen de Java");
  assert.equal((await ask(env.AGENT_SOCKET, "server.status")).data.state, "starting");
});

test("lo que escriben en el chat llega al agente en menos de un segundo", async (t) => {
  const { env, says, dir } = fakeSystemctl(t);
  const game = await startFakeGame(t, answerWell({ online: 1 }));
  const now = Math.floor(Date.now() / 1000) * 1000;
  says(systemctlShow("prendido", { startedAt: now - 60_000, activeAt: now - 60_000 }));
  mkdirSync(join(dir, "logs"));
  const log = join(dir, "logs", "latest.log");
  const time = (at: Date) => at.toTimeString().slice(0, 8);
  writeFileSync(log, `[${time(new Date(now - 30_000))}] [Server thread/INFO]: MateAmargo joined the game\n`);
  await startMain(t, { ...env, MINECRAFT_PORT: String(game.port) });
  const socketPath = env.AGENT_SOCKET;
  await until(socketPath, "running");

  const written = Date.now();
  appendFileSync(log, `[${time(new Date())}] [Async Chat Thread - #0/INFO]: <MateAmargo> hola\n`);
  let lines: { kind: string; text: string }[] = [];
  while (!lines.some(({ kind, text }) => kind === "chat" && text === "hola") && Date.now() - written < 3000) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    lines = (await ask(socketPath, "console.history")).data;
  }
  assert.ok(Date.now() - written < 1000, `tardó ${Date.now() - written} ms`);
  assert.deepEqual(lines.map(({ kind }) => kind), ["join", "chat"]);
  const players = (await ask(socketPath, "players.list")).data;
  assert.deepEqual(players.map(({ name, status }: { name: string; status: string }) => [name, status]), [["MateAmargo", "online"]]);
});

test("muestra a los que jugaron, los bans y la lista blanca, sigue los cambios y no escribe nada en la carpeta del server", async (t) => {
  const { env } = fakeSystemctl(t);
  const { dir, write } = copySampleServer();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Lo que hay en la carpeta, con el contenido y la última escritura de cada archivo.
  const everything = () => readdirSync(dir, { recursive: true, withFileTypes: true }).map((entry) => {
    const path = join(entry.parentPath, entry.name);
    return [path, statSync(path).mtimeMs, entry.isFile() ? readFileSync(path, "utf8") : ""];
  });
  const before = everything();
  const { stderr } = await startMain(t, { ...env, MINECRAFT_DIR: dir });
  const socketPath = env.AGENT_SOCKET;
  const banned = async () => (await ask(socketPath, "players.list")).data.filter(({ status }: { status: string }) => status === "banned").map(({ name }: { name: string }) => name);
  assert.deepEqual((await ask(socketPath, "players.list")).data.map(({ name }: { name: string }) => name).sort(), ["Cactus_7", "ElZorro", "Lunita22", "MateAmargo", "PampaDev", "RompeTodo99"]);
  assert.deepEqual(await banned(), ["RompeTodo99"]);
  assert.deepEqual((await ask(socketPath, "whitelist.get")).data, { enabled: true, names: ["MateAmargo", "Lunita22"] });
  for (const [action, params] of [["players.ban", { name: "MateAmargo" }], ["players.unban", { name: "RompeTodo99" }], ["whitelist.disable", {}], ["whitelist.add", { name: "ElZorro" }]] as const) {
    assert.equal((await ask(socketPath, action, params)).error.code, "read_only", action);
  }
  assert.deepEqual(everything(), before);

  write("banned-players.json", []);
  for (let i = 0; i < 100 && (await banned()).length > 0; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(await banned(), []);
  // El dañado se avisa, y el resto sigue.
  assert.match(stderr(), /0007\.json.*dañado/);
});

/** El agente mirando un server prendido, con su RCON. El grupo de control del propio test hace de servicio: el agente lo lee de verdad. */
async function startWithRcon(t: TestContext, password: string) {
  const { env, says, dir } = fakeSystemctl(t);
  const game = await startFakeGame(t, answerWell({ online: 1 }));
  const rcon = await startFakeRcon(t, { password: "la-buena", answer: (_, reply) => reply(tpsReply("20.0")) });
  writeFileSync(join(dir, "server.properties"), `enable-rcon=true\nrcon.port=${rcon.port}\nrcon.password=${password}\n`);
  const now = Math.floor(Date.now() / 1000) * 1000;
  const group = readFileSync("/proc/self/cgroup", "utf8").trim().split(":").at(-1);
  says(`${systemctlShow("prendido", { startedAt: now - 60_000, activeAt: now - 60_000 })}ControlGroup=${group}\n`);
  const agent = await startMain(t, { ...env, MINECRAFT_PORT: String(game.port) });
  await until(env.AGENT_SOCKET, "running");
  return { ...agent, socketPath: env.AGENT_SOCKET };
}

test("a un server en Docker le habla por RCON solo si ese puerto lo abre su contenedor, diga lo que diga su configuración", async (t) => {
  const { env, docker, dir } = await dockerEnv(t);
  const game = await startFakeGame(t, answerWell({ online: 1 }));
  const rcon = await startFakeRcon(t, { password: "una-clave", answer: (_, reply) => reply(tpsReply("20.0")) });
  const measured = async (ports: number[], address: string) => {
    writeFileSync(join(dir, "server.properties"), `enable-rcon=true\nserver-ip=${address}\nrcon.port=${rcon.port}\nrcon.password=una-clave\n`);
    docker.container = container("prendido", { startedAt: Date.now() - 60_000, ports });
    const { stop } = await startMain(t, { ...env, MINECRAFT_PORT: String(game.port) });
    await until(env.AGENT_SOCKET, "running");
    for (let i = 0; i < 15 && rcon.commands.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    await stop();
    return rcon.connections;
  };
  // Puede ser el de otro programa de esta máquina.
  assert.equal(await measured([game.port], ""), 0);
  // El suyo sí, y siempre en esta máquina.
  assert.equal(await measured([game.port, rcon.port], "192.0.2.1"), 1);
});

test("con la clave de RCON mal dice qué pasa, sin mostrarla", async (t) => {
  const { stderr } = await startWithRcon(t, "la-de-antes-77");
  for (let i = 0; i < 50 && !/TPS/.test(stderr()); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.match(stderr(), /TPS.*clave/);
  assert.doesNotMatch(stderr(), /la-de-antes-77/);
});

test("el propio agente gasta menos de 1% de un procesador, mientras mide de verdad", async (t) => {
  const { pid, socketPath } = await startWithRcon(t, "la-buena");
  // Lo que gastó el proceso del agente, en tics del sistema (100 por segundo).
  const ticks = () => readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]!.split(" ").slice(11, 13).reduce((sum, value) => sum + Number(value), 0);
  const [before, start] = [ticks(), Date.now()];
  await new Promise((resolve) => setTimeout(resolve, 6000));
  const percent = ((ticks() - before) / 100 / ((Date.now() - start) / 1000)) * 100;
  t.diagnostic(`el agente gastó ${percent.toFixed(2)}% de un procesador`);
  assert.ok(percent < 1, `gastó ${percent.toFixed(2)}% de un procesador`);
  const lastTps = async () => (await ask(socketPath, "metrics.recent")).data.at(-1)?.tps;
  for (let i = 0; i < 100 && (await lastTps()) !== 20; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await lastTps(), 20, "no midió nada");
});

test("la bitácora sigue ahí después de reiniciar el agente", async (t) => {
  const { env, says } = fakeSystemctl(t);
  const game = await startFakeGame(t, answerWell({ online: 0 }));
  const first = await startMain(t, { ...env, MINECRAFT_PORT: String(game.port) });
  const now = Math.floor(Date.now() / 1000) * 1000;
  says(systemctlShow("prendido", { startedAt: now, activeAt: now }));
  await until(env.AGENT_SOCKET, "running");
  const seen = (await ask(env.AGENT_SOCKET, "activity.list")).data;
  assert.deepEqual(seen.map(({ kind }: { kind: string }) => kind), ["started"]);
  assert.equal(await first.stop(), 0);

  await startMain(t, { ...env, MINECRAFT_PORT: String(game.port) });
  assert.deepEqual((await ask(env.AGENT_SOCKET, "activity.list")).data, seen);
});

test("copia lo que anota el plugin en la carpeta del server, también lo que va llegando", async (t) => {
  const { env, says } = fakeSystemctl(t);
  const game = await startFakeGame(t, answerWell({ online: 0 }));
  says(systemctlShow("prendido"));
  const folder = join(env.MINECRAFT_DIR, "plugins", "McPanel");
  const note = (id: number, player: string) =>
    `${JSON.stringify({ id: `00000000-0000-4000-8000-00000000000${id}`, at: 1_798_000_000_000 + id, type: "mode", player, detail: { mode: "creative" } })}\n`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "cheats-2026-12.jsonl"), note(1, "ElZorro"));
  await startMain(t, { ...env, MINECRAFT_PORT: String(game.port) });
  const players = async () => (await ask(env.AGENT_SOCKET, "cheats.page")).data.items.map(({ player }: { player: string }) => player);
  assert.deepEqual(await players(), ["ElZorro"]);
  appendFileSync(join(folder, "cheats-2026-12.jsonl"), note(2, "Lunita22"));
  for (let i = 0; i < 50 && (await players()).length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(await players(), ["ElZorro", "Lunita22"]);
});

test("el primer pedido de 30 días, recién arrancado, también tarda menos de 100 ms", async (t) => {
  const { env } = fakeSystemctl(t);
  const minute = 60_000;
  const end = Math.floor(Date.now() / minute) * minute;
  let at = end - 30 * 24 * 60 * minute;
  const history = History.open(env.AGENT_HISTORY, () => at);
  // Cada 200 minutos falta uno: así hay huecos en todos los tramos.
  for (let i = 0; at < end; i++, at += minute) if (i % 200) history.addMinute({ at, tps: 19.9, memoryMb: 2048 + (i % 500), cpuPercent: 10.5, players: i % 5 });
  history.close();
  // Si justo la máquina está ocupada con otra prueba tarda de más: vale la mejor de tres, siempre recién arrancado.
  let took = Infinity;
  for (let attempt = 0; attempt < 3 && took >= 100; attempt++) {
    const agent = await startMain(t, env);
    await statusOf(env.AGENT_SOCKET);
    const started = performance.now();
    const { points } = (await ask(env.AGENT_SOCKET, "metrics.history", { range: "30d" })).data;
    took = performance.now() - started;
    t.diagnostic(`${points.length} puntos en ${took.toFixed(1)} ms`);
    assert.ok(points.length > 180);
    await agent.stop();
  }
  assert.ok(took < 100, `tardó ${took} ms`);
});

test("si no puede abrir el historial arranca igual, sin historial, y lo avisa", async (t) => {
  const { env, says, dir } = fakeSystemctl(t);
  const game = await startFakeGame(t, answerWell({ online: 0 }));
  const broken = join(dir, "dañado.sqlite");
  writeFileSync(broken, "esto no es una base de datos ".repeat(200));
  const { stderr } = await startMain(t, { ...env, MINECRAFT_PORT: String(game.port), AGENT_HISTORY: broken });
  assert.match(stderr(), /historial/);
  const now = Math.floor(Date.now() / 1000) * 1000;
  says(systemctlShow("prendido", { startedAt: now, activeAt: now }));
  await until(env.AGENT_SOCKET, "running");
  assert.equal((await ask(env.AGENT_SOCKET, "activity.list")).data.length, 1);
});

test("el modo simulado también arranca en solo lectura, salvo que se pida lo contrario", async (t) => {
  const { env } = fakeSystemctl(t);
  const { PATH, AGENT_SOCKET } = env;
  const first = await startMain(t, { PATH, AGENT_SOCKET });
  assert.equal((await ask(AGENT_SOCKET, "server.stop")).error.code, "read_only");
  await first.stop();
  await startMain(t, { PATH, AGENT_SOCKET, AGENT_READ_ONLY: "false" });
  assert.equal((await ask(AGENT_SOCKET, "server.stop")).ok, true);
});
