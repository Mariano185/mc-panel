// Prueba el agente con un contenedor de verdad, donde corre un server de mentira. Hace falta un Docker sin root.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { ServerContainer } from "../agent/container.ts";
import { JAVA_IMAGE } from "../agent/container-template.ts";
import type { ActivityItem, ConsoleLine, ServerStatus } from "../agent/minecraft-server.ts";
import { DOCKER_ENV, DOCKER_SOCKET, MAVEN_IMAGE } from "../scripts/docker.ts";
import { freePort } from "../scripts/free-port.ts";
import { ask, statusOf } from "../test/agent.ts";

const execute = promisify(execFile);
const docker = async (...args: string[]) => (await execute("docker", args, { env: DOCKER_ENV })).stdout.trim();

// Una zona horaria que no es la de Docker: el contenedor tiene que usar la del agente.
process.env.TZ = "America/Argentina/Buenos_Aires";

/** Un server de mentira en su contenedor, y el agente mirándolo o manejándolo. Al terminar no queda nada. */
async function startAgent(t: TestContext, { readOnly = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "mc-panel-"));
  const dir = join(root, "server");
  mkdirSync(dir);
  const name = `mc-panel-prueba-${process.pid}`;
  t.after(async () => {
    await docker("rm", "-f", "-v", name).catch(() => {});
    rmSync(root, { recursive: true, force: true });
  });
  copyFileSync("container-test/FakeServer.java", join(dir, "FakeServer.java"));
  // Se compila con la otra imagen: la de correr no trae el compilador.
  await docker("run", "--rm", "-v", `${dir}:/w`, "-w", "/w", MAVEN_IMAGE, "sh", "-c", "javac FakeServer.java && jar cfe paper.jar FakeServer *.class");
  await docker("pull", "-q", JAVA_IMAGE);
  const [port, rconPort] = [await freePort(), await freePort()];
  writeFileSync(join(dir, "server.properties"), `server-port=${port}\n`);
  // Al lado de su carpeta, en la misma máquina.
  const outside = join(root, "ajeno.txt");
  writeFileSync(outside, "no lo tiene que ver");
  writeFileSync(join(dir, "mirar.txt"), ["/server/server.properties", outside, "/ajeno.txt", DOCKER_SOCKET].join("\n"));

  await new ServerContainer({ socketPath: DOCKER_SOCKET, name }).create({ dir, port, rconPort, memory: "128M" });
  const socketPath = join(root, "agent.sock");
  const start = async () => {
    const child = spawn(process.execPath, ["agent/main.ts"], {
      env: { ...process.env, AGENT_MODE: "docker", AGENT_READ_ONLY: String(readOnly), AGENT_SOCKET: socketPath, AGENT_HISTORY: join(root, "history.sqlite"), MINECRAFT_DIR: dir, MINECRAFT_PORT: String(port), MINECRAFT_CONTAINER: name, MINECRAFT_MEMORY: "128M", DOCKER_SOCKET },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = new Promise((resolve) => child.once("exit", resolve));
    await new Promise((resolve) => child.stdout.once("data", resolve));
    return () => (child.kill(), exited);
  };
  let stop = await start();
  t.after(() => stop());
  const read = async <T>(action: string) => (await ask(socketPath, action)).data as T;
  return {
    name, dir, port, rconPort, outside,
    restart: async () => {
      await stop();
      stop = await start();
    },
    send: (command: string) => ask(socketPath, "console.send", { command }),
    status: () => statusOf(socketPath) as Promise<ServerStatus>,
    lines: () => read<ConsoleLine[]>("console.history"),
    activity: async () => (await read<ActivityItem[]>("activity.list")).map(({ kind }) => kind),
    metrics: () => read<{ memoryMb: number }[]>("metrics.recent"),
  };
}

/** Espera a que pase algo, y lo devuelve. */
async function until<T>(what: string, look: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  let value = await look();
  for (const start = Date.now(); !done(value); value = await look()) {
    if (Date.now() - start > 30_000) throw new Error(`No llegó a ${what}: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return value;
}

test("el agente sigue a un server en un contenedor de verdad: arranque, caída y apagado", async (t) => {
  const { name, dir, port, rconPort, outside, status, lines, activity, metrics } = await startAgent(t);
  const reaches = (state: string) => until(state, status, (now) => now.state === state);
  assert.equal((await status()).state, "stopped");

  await docker("start", name);
  assert.equal((await reaches("running")).version, "De mentira");
  const said = await until("leer el registro", lines, (all) => all.some(({ text }) => text.startsWith("Done")));
  assert.ok(said.every(({ at }) => Math.abs(at - Date.now()) < 60_000), "las horas del registro están corridas");

  // Ve solo su carpeta, y no tiene ningún permiso especial ni cómo conseguirlo.
  const texts = said.map(({ text }) => text);
  for (const line of ["puede leer /server/server.properties", `no puede leer ${outside}`, "no puede leer /ajeno.txt", `no puede leer ${DOCKER_SOCKET}`, "CapEff: 0000000000000000", "CapBnd: 0000000000000000", "NoNewPrivs: 1"]) {
    assert.ok(texts.includes(line), `falta "${line}" en ${texts.join("\n")}`);
  }
  // Hacia afuera, solo el puerto del juego.
  const ports = (await docker("port", name)).split("\n");
  assert.deepEqual(ports.filter((line) => !line.startsWith(`${port}/tcp`)), [`${rconPort}/tcp -> 127.0.0.1:${rconPort}`]);
  const [sample] = await until("medir el uso", metrics, ({ length }) => length > 0);
  assert.ok(sample!.memoryMb > 5 && sample!.memoryMb < 512, `${sample!.memoryMb} MB`);

  writeFileSync(join(dir, "caerse"), "");
  assert.ok((await until("volver de la caída", status, ({ state, crashedAt }) => state === "running" && crashedAt !== null)).crashedAt! > Date.now() - 30_000);
  assert.deepEqual(await activity(), ["started", "crashed", "started"]);

  const stopped = docker("stop", name);
  await reaches("stopping");
  await stopped;
  await reaches("stopped");
  assert.deepEqual(await activity(), ["started", "crashed", "started", "stopped"]);
});

test("los comandos llegan enteros a un server de verdad, también después de reiniciar el agente", async (t) => {
  const { name, status, lines, send, restart } = await startAgent(t, { readOnly: false });
  const received = async () => (await lines()).flatMap(({ text }) => /^Comando: <(.*)>$/.exec(text)?.[1] ?? []);
  const startedAt = () => docker("inspect", "-f", "{{.State.StartedAt}}", name);
  // Con el server apagado se rechaza, y no queda guardado para cuando prenda.
  assert.equal((await send("say perdido")).ok, false);
  await docker("start", name);
  await until("prender", status, ({ state }) => state === "running");
  const since = await startedAt();

  const symbols = `say  ¡Ñandú! áéíóú ü ç €  "comillas" 'simples' \`inversas\` $HOME $(id) \\n \\ | & ; < > * ? # ~ % ^ {a} [b] 🐔 日本`;
  assert.equal((await send(symbols)).ok, true);
  await until("recibir el comando", received, ({ length }) => length > 0);
  assert.deepEqual(await received(), [symbols]);

  // Varios a la vez: cada uno en su línea.
  const many = Array.from({ length: 20 }, (_, n) => `say ${n} ${"x".repeat(200)}`);
  assert.ok((await Promise.all(many.map(send))).every(({ ok }) => ok));
  await until("recibir todos", received, ({ length }) => length > many.length);
  assert.deepEqual((await received()).slice(1).sort(), [...many].sort());

  await restart();
  assert.equal((await send("say sigo acá")).ok, true);
  await until("recibir el de después", received, (all) => all.includes("say sigo acá"));
  assert.ok(!(await lines()).some(({ text }) => text.includes("la consola")), "se cerró la entrada del server");
  assert.equal(await startedAt(), since, "el server se reinició");
});
