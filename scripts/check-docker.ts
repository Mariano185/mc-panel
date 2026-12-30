// Mira si esta máquina puede tener el server en Docker, sin cambiar nada. Si falta algo, dice qué es y cómo se arregla.
// Lo corre "mc-panel install" con el usuario de Docker, antes de instalar.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import { SAVE_LIMIT_SECONDS } from "../agent/container-template.ts";
import { Docker, DockerDown } from "../agent/docker.ts";
import { parseJavaProperties } from "../agent/server-properties.ts";
import { parseTimeout } from "../agent/systemd.ts";

const { values } = parseArgs({ options: { dir: { type: "string" }, port: { type: "string" }, container: { type: "string" } } });
const [dir, port, container] = [resolve(values.dir!), Number(values.port), values.container!];

const { username, uid } = userInfo();
const RUNTIME_DIR = `/run/user/${uid}`;
const docker = new Docker(process.env.DOCKER_SOCKET ?? `${RUNTIME_DIR}/docker.sock`);
/** Un poco más de lo que Docker espera al server. */
const SHUTDOWN_MINUTES = SAVE_LIMIT_SECONDS / 60 + 1;

/** Lo que contesta un comando, o null si falla: lo que no se puede saber cuenta como que falta. */
const answerOf = (program: string, ...args: string[]) =>
  promisify(execFile)(program, args, { env: { ...process.env, XDG_RUNTIME_DIR: RUNTIME_DIR }, timeout: 60_000 }).then(({ stdout }) => stdout.trim(), () => null);

/** Si hay un Docker que sirva. Sin él, lo demás no se puede mirar. */
async function dockerProblems(): Promise<string[]> {
  if (uid === 0) return ["Docker no puede ser el de root: quien le habla maneja toda la máquina. Instalalo para un usuario que no tenga nada más."];
  try {
    const { status, text } = await docker.ask("GET", "/info");
    if (status === 400 && text.includes("too new")) return ["Ese Docker es viejo: hace falta la versión 25 o una más nueva. Actualizalo."];
    if (status !== 200) return [`Docker contestó ${status}: ${text.trim()}`];
    const { SecurityOptions = [] } = JSON.parse(text) as { SecurityOptions?: string[] };
    return SecurityOptions.includes("name=rootless") ? [] : ["Ese Docker corre con root: quien le habla maneja toda la máquina. Hace falta uno sin root."];
  } catch (error) {
    if (!(error instanceof DockerDown)) throw error;
    return [`No hay un Docker sin root andando para ${username}. Si en esta máquina hay uno, corre con root y no sirve.`];
  }
}

/** Si Docker vuelve solo al prender la máquina, y si al apagarla se espera a que el server guarde. */
async function machineProblems(): Promise<string[]> {
  const [linger, enabled, timeout] = await Promise.all([
    answerOf("loginctl", "show-user", username, "--property=Linger", "--value"),
    answerOf("systemctl", "--user", "is-enabled", "docker"),
    answerOf("systemctl", "show", "--property=TimeoutStopUSec", "--value", `user@${uid}.service`),
  ]);
  const problems: string[] = [];
  if (linger !== "yes") problems.push(`Docker no arranca hasta que ${username} entre a la máquina. Se arregla, como root, con: loginctl enable-linger ${username}`);
  if (enabled !== "enabled") problems.push(`Docker no se prende con la máquina. Se arregla, como ${username}, con: systemctl --user enable docker`);
  const limit = !timeout ? 0 : (parseTimeout(timeout) ?? Infinity);
  if (limit < SHUTDOWN_MINUTES * 60_000) problems.push(`Al apagar la máquina, el sistema puede cortar el server antes de que termine de guardar: a user@${uid}.service hay que darle TimeoutStopSec=${SHUTDOWN_MINUTES}min.`);
  return problems;
}

/** Si en la carpeta hay un Paper que ande en ese puerto. Tiene que ser del usuario de Docker, que es con el que corre el server. */
async function folderProblems(): Promise<string[]> {
  const giveIt = `Se arregla, como root, con: chown -R ${username}: ${dir}`;
  const text = await readFile(join(dir, "server.properties"), "utf8").catch(() => null);
  if (text === null) return [`${username} no puede leer ${join(dir, "server.properties")}. ${giveIt}`];
  const problems: string[] = [];
  const properties = parseJavaProperties(text);
  const written = properties.get("server-port") ?? "25565";
  if (written !== String(port)) problems.push(`En server.properties el puerto del juego es ${written}, y no ${port}.`);
  if (properties.get("server-ip")) problems.push("En server.properties, server-ip tiene que quedar vacío: adentro de un contenedor esa dirección no existe.");
  if (!existsSync(join(dir, "paper.jar"))) problems.push(`Falta ${join(dir, "paper.jar")}: el programa del server tiene que llamarse así.`);
  const foreign = await answerOf("find", dir, "!", "-user", username, "-print", "-quit");
  if (foreign === null) problems.push(`No se pudo revisar de quién son los archivos de ${dir}. ${giveIt}`);
  else if (foreign) problems.push(`${foreign} no es de ${username}, así que el server no lo va a poder cambiar. ${giveIt}`);
  return problems;
}

/** Lo que se usa de lo que dice Docker de un contenedor. */
interface Found {
  Mounts?: { Source: string }[];
  HostConfig?: { PortBindings?: Record<string, unknown> };
}

/** Si hay lugar para el contenedor. Puede existir de una instalación anterior: desinstalar el panel no lo borra. */
async function placeProblems(): Promise<string[]> {
  const found = (await docker.get(`/containers/${container}/json`)) as Found | null;
  if (found) {
    const isOurs = found.Mounts?.some(({ Source }) => Source === dir) && found.HostConfig?.PortBindings?.[`${port}/tcp`];
    return isOurs ? [] : [`Ya hay un contenedor ${container}, con otra carpeta u otro puerto. Si no se usa más, apagalo y borralo, como ${username}, con: docker rm ${container}`];
  }
  const isFree = await new Promise<boolean>((done) => {
    const probe = createServer().once("error", () => done(false));
    probe.listen(port, () => probe.close(() => done(true)));
  });
  return isFree ? [] : [`El puerto ${port} ya lo usa otro programa. Si es el server viejo, apagalo.`];
}

const broken = await dockerProblems();
const problems = [...broken, ...(await machineProblems()), ...(await folderProblems()), ...(broken.length > 0 ? [] : await placeProblems())];
if (problems.length > 0) {
  console.error(["Así no se puede tener el server en Docker:", ...problems.map((problem) => `- ${problem}`)].join("\n"));
  console.error("Cómo preparar la máquina: https://github.com/Mariano185/mc-panel/blob/main/docs/docker.md");
  process.exit(1);
}
