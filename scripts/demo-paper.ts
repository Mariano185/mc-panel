// Levanta un Paper descartable en un contenedor, con el plugin, y el panel para manejarlo. Se corta con Ctrl+C, y no queda nada prendido ni guardado.
// Hace falta un Docker sin root. Al correrlo aceptás el EULA de Minecraft para ese server.
//   --lan  deja abrir el panel desde otro equipo de la red
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ServerContainer } from "../agent/container.ts";
import { JAVA_IMAGE } from "../agent/container-template.ts";
import { DOCKER_ENV, DOCKER_SOCKET } from "./docker.ts";
import { freePort } from "./free-port.ts";
import { preparePaper } from "./paper.ts";
import { runDemo } from "./run-demo.ts";

const { values: options } = parseArgs({ options: { lan: { type: "boolean" } } });
const name = `mc-panel-paper-${process.pid}`;
const docker = (...args: string[]) => execFileSync("docker", args, { env: DOCKER_ENV, stdio: ["ignore", "ignore", "inherit"] });

const root = mkdtempSync(join(tmpdir(), "mc-panel-paper-"));
process.once("exit", () => {
  try {
    docker("rm", "-f", "-v", name);
  } catch {
    console.error(`No se pudo borrar el contenedor ${name}. Borralo con: docker rm -f ${name}`);
  }
  rmSync(root, { recursive: true, force: true });
});
// Si se corta antes de que ande el panel, también hay que borrar todo.
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const cancel = () => process.exit(130);
for (const signal of SIGNALS) process.on(signal, cancel);

const dir = join(root, "server");
const memory = "2G";
const [port, rconPort] = [await freePort(), await freePort()];
try {
  mkdirSync(dir);
  console.log("Bajando Java y Paper…");
  docker("pull", "-q", JAVA_IMAGE);
  await preparePaper(dir, { "server-port": port, "white-list": "false", "enable-rcon": "true", "rcon.port": rconPort, "rcon.password": randomBytes(16).toString("hex") });
  writeFileSync(join(dir, "eula.txt"), "eula=true\n");
  await new ServerContainer({ socketPath: DOCKER_SOCKET, name }).create({ dir, port, rconPort, memory });
  docker("start", name);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

for (const signal of SIGNALS) process.off(signal, cancel);
runDemo({
  AGENT_MODE: "docker",
  AGENT_READ_ONLY: "false",
  AGENT_HISTORY: join(root, "history.sqlite"),
  MINECRAFT_DIR: dir,
  MINECRAFT_PORT: String(port),
  MINECRAFT_CONTAINER: name,
  MINECRAFT_MEMORY: memory,
  DOCKER_SOCKET,
}, options);
console.log(`Paper está arrancando: tarda un minuto. Para entrar con Minecraft, la dirección es localhost:${port}`);
