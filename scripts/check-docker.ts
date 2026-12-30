// Mira si esta máquina puede tener el server en Docker, sin cambiar nada. Si falta algo, dice qué es y cómo se arregla.
// Lo único que puede dejar es la imagen de Java, que se usa después.
// Lo corre "mc-panel install" con el usuario de Docker, antes de instalar.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createSocket } from "node:dgram";
import { existsSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { JAVA_IMAGE, SAVE_LIMIT_SECONDS } from "../agent/container-template.ts";
import { Docker, DockerDown } from "../agent/docker.ts";
import { parseJavaProperties } from "../agent/server-properties.ts";
import { parseTimeout } from "../agent/systemd.ts";

const { values } = parseArgs({ options: { dir: { type: "string" }, port: { type: "string" }, container: { type: "string" }, memory: { type: "string" } } });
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
  const [real, home] = await Promise.all([dir, userInfo().homedir].map((path) => realpath(path).catch(() => path)));
  if (`${home}/`.startsWith(real === "/" ? real : `${real}/`)) return [`${dir} no puede ser la carpeta personal de ${username}, ni una que la tenga adentro: el server podría cambiar cómo arranca Docker. Poné el server en una carpeta aparte.`];
  const chownHint = `Se arregla, como root, con: chown -R ${username}: ${dir}`;
  const text = await readFile(join(dir, "server.properties"), "utf8").catch(() => null);
  if (text === null) return [`${username} no puede leer ${join(dir, "server.properties")}. ${chownHint}`];
  const problems: string[] = [];
  const properties = parseJavaProperties(text);
  const written = properties.get("server-port") ?? "25565";
  if (written !== String(port)) problems.push(`En server.properties el puerto del juego es ${written}, y no ${port}.`);
  if (properties.get("server-ip")) problems.push("En server.properties, server-ip tiene que quedar vacío: adentro de un contenedor esa dirección no existe.");
  if (!existsSync(join(dir, "paper.jar"))) problems.push(`Falta ${join(dir, "paper.jar")}: el programa del server tiene que llamarse así.`);
  const foreign = await answerOf("find", dir, "!", "-user", username, "-print", "-quit");
  if (foreign === null) problems.push(`No se pudo revisar de quién son los archivos de ${dir}. ${chownHint}`);
  else if (foreign) problems.push(`${foreign} no es de ${username}, así que el server no lo va a poder cambiar. ${chownHint}`);
  return problems;
}

/** Lo que se usa de lo que dice Docker de un contenedor. */
interface Found {
  Config?: { Cmd?: string[] };
  Mounts?: { Source: string }[];
  HostConfig?: { PortBindings?: Record<string, unknown> };
  NetworkSettings?: { Ports?: Record<string, { HostPort: string }[] | null> };
}

/** Si hay lugar para el contenedor. Puede existir de una instalación anterior: desinstalar el panel no lo borra. */
async function placeProblems(): Promise<string[]> {
  const found = (await docker.get(`/containers/${container}/json`)) as Found | null;
  if (found) {
    const isOurs = found.Mounts?.some(({ Source }) => Source === dir) && found.HostConfig?.PortBindings?.[`${port}/tcp`] && found.Config?.Cmd?.includes(`-Xmx${values.memory}`);
    return isOurs ? [] : [`Ya hay un contenedor ${container}, con otra carpeta, otro puerto u otra memoria. Apagalo y borralo, como ${username}, con: docker rm ${container}. Lo del server está en su carpeta, y no se borra.`];
  }
  const isFree = await new Promise<boolean>((done) => {
    const probe = createServer().once("error", () => done(false));
    probe.listen(port, () => probe.close(() => done(true)));
  });
  return isFree ? [] : [`El puerto ${port} ya lo usa otro programa. Si es el server viejo, apagalo.`];
}

const PROBE_PORT = 7777;
/** Le contesta a cada uno que entra con qué IP lo ve, y se apaga solo. En la imagen de Java no hay otra cosa con qué hacerlo que Perl. */
const PROBE = `use Socket; alarm 30; socket S, PF_INET, SOCK_STREAM, 6; bind S, sockaddr_in(${PROBE_PORT}, INADDR_ANY) or die; listen S, 9; while ($p = accept C, S) { syswrite C, inet_ntoa((sockaddr_in $p)[1]); close C }`;

/** Si el server va a ver la IP verdadera de quien entra. Se prueba con un contenedor que se borra solo, entrando desde la dirección de esta máquina. */
async function addressProblems(): Promise<string[]> {
  const address = await ownAddress();
  if (!address) return ["Esta máquina no tiene red: no se puede comprobar si el server ve la IP de cada jugador."];
  const probe = `mc-panel-prueba-${randomUUID()}`;
  const body = {
    Image: JAVA_IMAGE, Entrypoint: ["perl"], Cmd: ["-e", PROBE], ExposedPorts: { [`${PROBE_PORT}/tcp`]: {} },
    HostConfig: { AutoRemove: true, CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"], PortBindings: { [`${PROBE_PORT}/tcp`]: [{ HostPort: "" }] } },
  };
  const create = () => docker.post(`/containers/create?name=${probe}`, { body });
  try {
    if (!(await create())) {
      console.log("Bajando la imagen de Java");
      await docker.pull(JAVA_IMAGE);
      await create();
    }
    await docker.post(`/containers/${probe}/start`);
    const { NetworkSettings } = (await docker.get(`/containers/${probe}/json`)) as Found;
    const seen = await firstAnswer(address, Number(NetworkSettings?.Ports?.[`${PROBE_PORT}/tcp`]?.[0]?.HostPort));
    if (seen === address) return [];
    if (seen === "") return ["No se pudo entrar a un contenedor de prueba, así que no se sabe si el server ve la IP de cada jugador. Fijate si hay un firewall."];
    return [`Docker le esconde al server la IP de los jugadores: los ve a todos con ${seen}. Así, banear la IP de uno deja afuera a todos.`];
  } catch (error) {
    return [`No se pudo probar con un contenedor: ${(error as Error).message}`];
  } finally {
    await docker.post(`/containers/${probe}/kill`).catch(() => {});
  }
}

/** Con qué dirección sale esta máquina a la red. No manda nada: alcanza con que el sistema elija por dónde iría. */
function ownAddress(): Promise<string | null> {
  return new Promise((done) => {
    const socket = createSocket("udp4");
    socket.connect(9, "192.0.2.1", (error?: Error) => {
      const address = error ? null : socket.address().address;
      socket.close();
      done(address);
    });
  });
}

/** Lo primero que contesta, o "" si no contesta a tiempo: recién prendido puede tardar. */
async function firstAnswer(host: string, port: number): Promise<string> {
  for (const deadline = Date.now() + 5000; Date.now() < deadline; await sleep(250)) {
    const answer = await new Promise<string>((done) => {
      let text = "";
      const socket = connect({ host, port, timeout: 1000 }).on("data", (chunk) => (text += chunk));
      socket.on("timeout", () => socket.destroy()).on("error", () => {}).on("close", () => done(text));
    });
    if (answer) return answer;
  }
  return "";
}

const broken = await dockerProblems();
const problems = [...broken, ...(await machineProblems()), ...(await folderProblems())];
if (broken.length === 0) problems.push(...(await placeProblems()), ...(await addressProblems()));
if (problems.length > 0) {
  // Lo lee root en su terminal, y algo de lo que dicen lo pudo escribir el server.
  console.error(["Así no se puede tener el server en Docker:", ...problems.map((problem) => `- ${problem.replace(/\p{Cc}/gu, "?")}`)].join("\n"));
  console.error("Cómo preparar la máquina: https://github.com/Mariano185/mc-panel/blob/main/docs/docker.md");
  process.exit(1);
}
