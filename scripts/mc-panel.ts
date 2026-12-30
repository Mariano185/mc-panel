#!/usr/bin/env node
// Instala el panel como servicio, lo actualiza, vuelve a la versión anterior y lo desinstala. Es un solo archivo, sin
// nada más del repo, porque se baja suelto para la primera instalación.
import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { BlockList, createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const HELP = `Uso, como root:
  mc-panel install [versión]     Instala el panel. Pregunta lo que no se le diga con las opciones.
  mc-panel update [versión]      Pasa a otra versión: si no se dice cuál, a la última.
  mc-panel rollback              Vuelve a la versión anterior.
  mc-panel admin                 Da un enlace para crear la cuenta de admin o, si ya está, cambiarle la contraseña.
  mc-panel uninstall             Saca todo, con la configuración, las cuentas y el historial.

Opciones de install:
  --dir          La carpeta del server de Minecraft
  --docker-user  Si el server va en Docker, el usuario que tiene el Docker sin root
  --service      Si no va en Docker, su servicio de systemd
  --memory       Con Docker, la memoria para el server, como 4G
  --manage       Con Docker, para manejar el server desde el panel. Si no, solo se lo mira
  --game-port    El puerto del juego
  --host         La dirección de esta máquina donde se abre el panel
  --port         El puerto donde se abre el panel
  --url          Solo si se entra por un proxy con HTTPS: la dirección con la que se abre, como https://panel.example.com

Opciones de uninstall:
  --yes          No preguntar`;

/** De dónde se bajan las versiones. Se cambia solo para probar la instalación. */
const RELEASES = process.env.MC_PANEL_RELEASES ?? "https://github.com/Mariano185/mc-panel/releases";

const LIB = "/usr/local/lib/mc-panel";
const VERSIONS = join(LIB, "versions");
/** Enlaces a la versión en uso y a la que estaba antes. */
const CURRENT = join(LIB, "current");
const PREVIOUS = join(LIB, "previous");
const COMMAND = "/usr/local/bin/mc-panel";
const CONFIG = "/etc/mc-panel";
const DATA = "/var/lib/mc-panel";
/** Las cuentas van aparte: las puede leer solo el panel. */
const ACCOUNTS = "/var/lib/mc-panel-accounts";
const UNITS = "/etc/systemd/system";
const PANEL = "mc-panel";
const AGENT = "mc-panel-agent";
/** El contenedor del server, si va en Docker. */
const CONTAINER = "mc-panel-server";
/** Lo que cada servicio tiene que saber de esta máquina, al lado de su archivo. */
const LOCAL_CONFIG = [PANEL, AGENT].map((name) => join(UNITS, `${name}.service.d`));

const MIN_NODE = 26;
/** Desde ahí systemd dice la hora como la lee el agente. */
const MIN_SYSTEMD = 251;
const START_TIMEOUT_MS = 40_000;

const VERSION = /^v\d+\.\d+\.\d+$/;
const USER_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
/** La memoria, como la escribe Java. */
const MEMORY = /^[1-9]\d{0,5}[MG]$/;
const SERVICE_NAME = /^[A-Za-z0-9_][A-Za-z0-9:_.@-]*$/;
/** Sin espacios ni símbolos: la ruta va a archivos de systemd, donde algunos significan otra cosa. */
const SAFE_PATH = /^\/[A-Za-z0-9._/@+-]+$/;

/** Las redes de una casa o de una VPN. */
const PRIVATE = new BlockList();
for (const [address, prefix] of [["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10]] as const) PRIVATE.addSubnet(address, prefix);

/** Un problema que se le explica a quien corre el comando, sin el detalle de dónde se cortó. */
class Problem extends Error {}

function run(program: string, args: string[], options: SpawnSyncOptions = {}): string {
  const { status, stdout, stderr, error } = spawnSync(program, args, { ...options, encoding: "utf8" });
  if (error) throw new Problem(`No se puede usar ${program}: ${error.message}`);
  if (status !== 0) throw new Problem(`Falló "${[program, ...args].join(" ")}". ${stderr ?? ""}`.trim());
  return stdout ?? "";
}

const works = (program: string, ...args: string[]) => spawnSync(program, args, { stdio: "ignore" }).status === 0;
const systemctl = (...args: string[]) => run("systemctl", args);

// Las versiones publicadas

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url).catch((error: Error) => {
    throw new Problem(`No se puede bajar ${url}: ${(error.cause as Error | undefined)?.message ?? error.message}`);
  });
  if (!response.ok) throw new Problem(`No se puede bajar ${url}: contestó ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}

/** La última publicada: GitHub manda de "latest" a la página de esa versión. */
async function latestVersion(): Promise<string> {
  const response = await fetch(`${RELEASES}/latest`, { redirect: "manual" }).catch((error: Error) => {
    throw new Problem(`No se puede saber cuál es la última versión: ${(error.cause as Error | undefined)?.message ?? error.message}`);
  });
  const version = basename(response.headers.get("location") ?? "");
  if (!VERSION.test(version)) throw new Problem("No se encontró ninguna versión publicada.");
  return version;
}

async function chooseVersion(asked: string | undefined): Promise<string> {
  if (asked === undefined) return latestVersion();
  const version = asked.startsWith("v") ? asked : `v${asked}`;
  if (!VERSION.test(version)) throw new Problem(`"${asked}" no es una versión. Se escriben así: v0.1.0`);
  return version;
}

/** Baja una versión y la abre en una carpeta temporal, después de comprobar que es la que se publicó. */
async function fetchVersion(version: string): Promise<string> {
  const name = `mc-panel-${version}.tar.gz`;
  console.log(`Bajando ${name}`);
  const [archive, sums] = await Promise.all([name, "SHA256SUMS"].map((file) => download(`${RELEASES}/download/${version}/${file}`)));
  const expected = sums!.toString("utf8").split("\n").map((line) => line.split("  ")).find(([, file]) => file === name)?.[0];
  const actual = createHash("sha256").update(archive!).digest("hex");
  if (actual !== expected) throw new Problem(`${name} no coincide con su suma de verificación. No se instala.`);

  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  run("tar", ["-xzf", "-", "-C", dir, "--no-same-owner"], { input: archive });
  const inside = `v${(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version: string }).version}`;
  if (inside !== version) throw new Problem(`${name} trae adentro la ${inside}. No se instala.`);
  return dir;
}

const versionAt = (link: string) => (existsSync(link) ? basename(readlinkSync(link)) : null);

/** Cambia un enlace de una sola vez: nunca queda sin apuntar a nada. */
function point(link: string, version: string) {
  const next = `${link}.new`;
  rmSync(next, { force: true });
  symlinkSync(join("versions", version), next);
  renameSync(next, link);
}

function store(version: string, from: string) {
  const dir = join(VERSIONS, version);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(VERSIONS, { recursive: true });
  cpSync(from, dir, { recursive: true });
}

/** Pone en marcha una versión que ya está guardada. */
function activate(version: string) {
  const units = join(VERSIONS, version, "systemd");
  for (const name of readdirSync(units)) writeFileSync(join(UNITS, name), readFileSync(join(units, name)), { mode: 0o644 });
  point(CURRENT, version);
  systemctl("daemon-reload");
  systemctl("restart", AGENT, PANEL);
}

/** Dónde se abre el panel, según su configuración: en esta máquina y, si hay un proxy, desde afuera. */
function panelAddress(): { HOST: string; PORT: string; PANEL_URL: string } {
  const { HOST, PORT, PANEL_URL = "" } = Object.fromEntries(readFileSync(join(CONFIG, "panel.env"), "utf8").split("\n").map((line) => line.split("=", 2))) as Record<string, string>;
  return { HOST: HOST!, PORT: PORT!, PANEL_URL };
}

/** Espera a que contesten los dos. Al agente le habla con el usuario del panel, para comprobar también sus permisos. */
async function waitUntilRunning() {
  const { HOST, PORT } = panelAddress();
  const agentAnswers = () => works("runuser", "-u", PANEL, "--", "env", "AGENT_SOCKET=/run/mc-panel/agent.sock", nodePath(), join(CURRENT, "scripts/check-agent.ts"));
  const panelAnswers = () => fetch(`http://${HOST}:${PORT}/login`, { signal: AbortSignal.timeout(5000) }).then((response) => response.ok, () => false);
  const missing = async () => (!agentAnswers() ? AGENT : !(await panelAnswers()) ? PANEL : null);

  const deadline = Date.now() + START_TIMEOUT_MS;
  let service = await missing();
  while (service !== null && Date.now() < deadline) {
    await sleep(1000);
    service = await missing();
  }
  if (service === null) return;
  console.error(run("journalctl", ["--unit", service, "--lines", "15", "--no-pager", "--output", "cat"]));
  throw new Problem(`${service} no quedó andando: arriba está lo último que dijo.`);
}

// Antes de tocar nada

/** El Node que van a usar los servicios: systemd lo busca en estas carpetas, y no en las de quien lo instala. */
function nodePath(): string {
  const path = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin"].map((dir) => join(dir, "node")).find((file) => existsSync(file));
  if (!path) throw new Problem("Los servicios no van a encontrar Node: tiene que estar en /usr/local/bin o en /usr/bin.");
  return path;
}

function checkMachine() {
  const major = Number(/^v(\d+)/.exec(run(nodePath(), ["--version"]))?.[1]);
  if (!(major >= MIN_NODE)) throw new Problem(`Hace falta Node ${MIN_NODE} o más nuevo, y ${nodePath()} es el ${major}.`);
  const systemd = Number(/^systemd (\d+)/.exec(run("systemctl", ["--version"]))?.[1]);
  if (!(systemd >= MIN_SYSTEMD)) throw new Problem(`Hace falta systemd ${MIN_SYSTEMD} o más nuevo, y este es el ${systemd}.`);
}

/** Si algo ya existe no es de esta instalación, y desinstalar se lo llevaría. */
function checkNothingInstalled() {
  if (existsSync(CURRENT)) throw new Problem(`Ya está instalada la ${versionAt(CURRENT)}. Para cambiar de versión: mc-panel update`);
  const units = [PANEL, AGENT].map((name) => join(UNITS, `${name}.service`));
  const found = [LIB, COMMAND, CONFIG, DATA, ACCOUNTS, ...units, ...LOCAL_CONFIG].filter((path) => existsSync(path));
  if (works("getent", "group", PANEL)) found.push(`el grupo ${PANEL}`);
  for (const user of [PANEL, AGENT]) if (works("id", user)) found.push(`el usuario ${user}`);
  if (found.length > 0) throw new Problem(`Ya existe ${found.join(", ")}. Si quedó de una instalación cortada, sacalo con este mismo comando y "uninstall"`);
}

const privateAddresses = () =>
  Object.values(networkInterfaces()).flat().filter((address) => address?.family === "IPv4" && !address.internal && PRIVATE.check(address.address)).map((address) => address!.address);

const isPort = (text: string) => /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65535;

const canListen = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const listener = createServer().once("error", () => resolve(false));
    listener.listen({ host, port }, () => listener.close(() => resolve(true)));
  });

/** Lo mismo que revisa el panel al arrancar. */
const isPublicUrl = (text: string) => {
  const url = URL.parse(text);
  return url?.protocol === "https:" && url.href === `${url.origin}/`;
};

interface Question {
  question: string;
  suggested?: () => string | undefined;
  /** Si se puede dejar vacío. */
  optional?: boolean;
  /** Si es solo para un server que corre ahí. */
  only?: "docker" | "systemd";
  problem: (answer: string) => string | null;
}

/** Lo que hay que saber para instalar: qué se pregunta, qué se propone y qué tiene de malo una respuesta. */
const QUESTIONS = {
  dir: {
    question: "Carpeta del server de Minecraft",
    problem: (dir: string) =>
      !SAFE_PATH.test(dir) ? "Tiene que ser una ruta completa, sin espacios ni símbolos." : !existsSync(join(dir, "server.properties")) ? "En esa carpeta no hay un server.properties." : null,
  },
  "docker-user": {
    question: "Si va en Docker, el usuario que tiene el Docker sin root (si no, Enter)",
    optional: true,
    problem: (user: string) => (user === "" || (USER_NAME.test(user) && works("id", user)) ? null : "Ese usuario no existe."),
  },
  service: {
    only: "systemd",
    question: "Su servicio de systemd",
    suggested: () => "minecraft.service",
    problem: (service: string) =>
      !SERVICE_NAME.test(service) ? "No es un nombre de servicio." : systemctl("show", "--property=LoadState", "--value", "--", service).trim() !== "loaded" ? "Ese servicio no existe." : null,
  },
  memory: { only: "docker", question: "Memoria para el server", suggested: () => "4G", problem: (memory: string) => (MEMORY.test(memory) ? null : "Tiene que ser como 4G o 4096M.") },
  manage: {
    only: "docker",
    question: "¿Manejarlo desde el panel? Si no, solo se lo mira (si/no)",
    suggested: () => "no",
    optional: true,
    problem: (answer: string) => (answer === "" || YES.test(answer) || /^no$/i.test(answer) ? null : "Contestá si o no."),
  },
  "game-port": { question: "Puerto del juego", suggested: () => "25565", problem: (port: string) => (isPort(port) ? null : "Tiene que ser un puerto, de 1 a 65535.") },
  host: {
    question: "Dirección de esta máquina donde se abre el panel",
    suggested: () => privateAddresses()[0],
    problem: (host: string) =>
      ["127.0.0.1", ...privateAddresses()].includes(host) ? null : `Tiene que ser una dirección de esta máquina en la red de casa o en una VPN: ${["127.0.0.1", ...privateAddresses()].join(", ")}`,
  },
  port: { question: "Puerto donde se abre el panel", suggested: () => "4321", problem: (port: string) => (isPort(port) ? null : "Tiene que ser un puerto, de 1 a 65535.") },
  url: {
    question: "Dirección de afuera, solo si se entra por un proxy con HTTPS (si no, Enter)",
    optional: true,
    problem: (url: string) => (url === "" || isPublicUrl(url) ? null : "Tiene que ser con https y sin nada después del nombre, como https://panel.example.com"),
  },
} satisfies Record<string, Question>;

const YES = /^s[ií]$/i;

type Answers = Record<keyof typeof QUESTIONS, string>;

/** Pregunta lo que no vino en las opciones. Lo que vino mal en una opción no se pregunta: se corta. */
async function askWhatIsMissing(given: Partial<Answers>): Promise<Answers> {
  const answers: Partial<Answers> = {};
  for (const [name, asked] of Object.entries(QUESTIONS) as [keyof Answers, Question][]) {
    const value = given[name];
    if (asked.only && asked.only !== (answers["docker-user"] ? "docker" : "systemd")) {
      if (value !== undefined) throw new Problem(`--${name} ${asked.only === "docker" ? "va solo" : "no va"} con --docker-user.`);
      answers[name] = "";
      continue;
    }
    if (value !== undefined) {
      const problem = asked.problem(value);
      if (problem) throw new Problem(`--${name} ${value}: ${problem}`);
      answers[name] = value;
      continue;
    }
    if (!process.stdin.isTTY && asked.optional) {
      answers[name] = "";
      continue;
    }
    if (!process.stdin.isTTY) throw new Problem(`Falta --${name}: ${asked.question}.`);
    const suggested = asked.suggested?.();
    while (answers[name] === undefined) {
      const answer = (await ask(`${asked.question}${suggested ? ` [${suggested}]` : ""}: `)) || suggested || "";
      const problem = asked.problem(answer);
      if (problem) console.error(problem);
      else answers[name] = answer;
    }
  }
  return answers as Answers;
}

async function ask(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  terminal.once("SIGINT", () => process.exit(130));
  const answer = await terminal.question(question);
  terminal.close();
  return answer.trim();
}

// Los comandos

async function install(asked: string | undefined, given: Partial<Answers>) {
  checkMachine();
  checkNothingInstalled();
  const answers = await askWhatIsMissing(given);
  if (!(await canListen(answers.host, Number(answers.port)))) throw new Problem(`No se puede abrir ${answers.host}:${answers.port}. Puede que ya lo use otro programa.`);
  const version = await chooseVersion(asked);
  const files = await fetchVersion(version);
  checkAccounts(version, files, answers.url);
  if (answers["docker-user"]) checkDocker(version, files, answers);

  try {
    run("useradd", ["--system", "--user-group", "--no-create-home", "--home-dir", "/nonexistent", "--shell", "/usr/sbin/nologin", PANEL]);
    if (!answers["docker-user"]) run("useradd", ["--system", "--gid", PANEL, "--no-create-home", "--home-dir", "/nonexistent", "--shell", "/usr/sbin/nologin", AGENT]);
    writeConfig(answers);
    store(version, files);
    activate(version);
    symlinkSync(join(CURRENT, "scripts/mc-panel.ts"), COMMAND);
    await waitUntilRunning();
    systemctl("enable", "--quiet", AGENT, PANEL);
  } catch (error) {
    console.error("No se pudo instalar. Se saca lo que se llegó a poner.");
    removeEverything();
    throw error;
  }
  const directUrl = `http://${answers.host}:${answers.port}`;
  if (!filtersAddresses(directUrl)) {
    console.log("Aviso: en esta máquina systemd no puede limitar con qué direcciones habla cada servicio. Pasa en los contenedores sin privilegios. El resto de las restricciones no depende de eso. No abras el puerto del panel en el router.");
  }
  console.log(`Listo, quedó instalada la ${version}: ${answers.url || directUrl}`);
  admin("--if-missing");
}

/** Si Docker o la máquina no están listos para el server, dice qué falta y corta. Lo mira con el usuario de Docker. */
function checkDocker(version: string, files: string, { dir, "docker-user": user, memory, "game-port": port }: Answers) {
  const script = join(files, "scripts/check-docker.ts");
  if (!existsSync(script)) fail(`La ${version} no se puede instalar con un server en Docker. Elegí otra.`);
  console.log("Revisando si el server va a andar bien en Docker");
  // La carpeta temporal la puede leer solo root.
  chmodSync(files, 0o755);
  // Desde /, porque ese usuario puede no tener permiso para entrar donde está parado root.
  const { status } = spawnSync("runuser", ["-u", user, "--", nodePath(), script, "--dir", dir, "--port", port, "--container", CONTAINER, "--memory", memory], { cwd: "/", stdio: ["ignore", "inherit", "inherit"] });
  if (status !== 0) fail("No se instaló nada.");
}

/** Si systemd no puede filtrar, no dice nada: hay que probar si un servicio sin permiso para usar la red llega igual. */
function filtersAddresses(url: string): boolean {
  const visit = `fetch(${JSON.stringify(`${url}/login`)}, { signal: AbortSignal.timeout(3000) }).then(() => {}, () => process.exit(1))`;
  return !works("systemd-run", "--quiet", "--wait", "--collect", "--property=IPAddressDeny=any", nodePath(), "-e", visit);
}

function writeConfig({ dir, "docker-user": dockerUser, service, memory, manage, "game-port": gamePort, host, port, url }: Answers) {
  mkdirSync(CONFIG, { mode: 0o755 });
  // Los lee systemd antes de cambiar de usuario: no hace falta que los pueda leer nadie más que root.
  const write = (name: string, lines: string[]) => writeFileSync(join(CONFIG, name), `${lines.join("\n")}\n`, { mode: 0o600 });
  const uid = dockerUser && run("id", ["-u", dockerUser]).trim();
  const mode = dockerUser
    ? ["AGENT_MODE=docker", `AGENT_READ_ONLY=${!YES.test(manage)}`, `MINECRAFT_CONTAINER=${CONTAINER}`, `MINECRAFT_MEMORY=${memory}`, `DOCKER_SOCKET=/run/user/${uid}/docker.sock`]
    : ["AGENT_MODE=real", "AGENT_READ_ONLY=true", `MINECRAFT_SERVICE=${service}`];
  write("agent.env", [...mode, `MINECRAFT_DIR=${dir}`, `MINECRAFT_PORT=${gamePort}`]);
  write("panel.env", [`HOST=${host}`, `PORT=${port}`, ...(url ? [`PANEL_URL=${url}`] : [])]);
  const [panel, agent] = LOCAL_CONFIG as [string, string];
  for (const path of [panel, agent]) mkdirSync(path, { mode: 0o755 });
  writeFileSync(join(panel, "server.conf"), `# El panel no ve la carpeta del server.\n[Service]\nInaccessiblePaths=-${dir}\n`, { mode: 0o644 });
  writeFileSync(join(agent, "server.conf"), `${dockerUser ? dockerAgent(dockerUser, uid) : ""}# El agente ve la carpeta del server, y no puede escribir en ella.\n[Service]\nBindReadOnlyPaths=${dir}\n`, { mode: 0o644 });
}

/** Lo que cambia del agente cuando le habla a Docker: quien puede hacerlo es el dueño de ese Docker, así que corre con ese usuario. */
const dockerAgent = (user: string, uid: string) => `# Arranca después que ese usuario, para ver su Docker, y se apaga antes.
[Unit]
Wants=user@${uid}.service
After=user@${uid}.service

[Service]
User=${user}
# La carpeta del server ya es de ese usuario: no le hace falta ningún permiso especial.
AmbientCapabilities=
CapabilityBoundingSet=
# Lo mismo que ProtectHome=tmpfs, sin tapar /run/user, que es donde está el socket de Docker.
ProtectHome=no
TemporaryFileSystem=/home:ro /root:ro

`;

/** La versión en uso, o corta si no hay nada instalado. */
function installedVersion(): string {
  return versionAt(CURRENT) ?? fail("El panel no está instalado. Para instalarlo: mc-panel install");
}

function fail(message: string): never {
  throw new Problem(message);
}

/** Cambia de versión. Si la nueva no anda, vuelve a la que estaba. */
async function switchTo(version: string, from: string) {
  checkAccounts(version, join(VERSIONS, version), panelAddress().PANEL_URL);
  try {
    activate(version);
    await waitUntilRunning();
  } catch (error) {
    console.error(`La ${version} no anda. Se vuelve a la ${from}.`);
    activate(from);
    await waitUntilRunning();
    throw error;
  }
  point(PREVIOUS, from);
}

async function update(asked: string | undefined) {
  checkMachine();
  const from = installedVersion();
  const version = await chooseVersion(asked);
  if (version === from) return console.log(`Ya está instalada la ${version}.`);
  const files = await fetchVersion(version);
  try {
    store(version, files);
    await switchTo(version, from);
  } finally {
    // Quedan la que está en uso y la anterior.
    const kept = [versionAt(CURRENT), versionAt(PREVIOUS)];
    for (const name of readdirSync(VERSIONS)) if (!kept.includes(name)) rmSync(join(VERSIONS, name), { recursive: true });
  }
  console.log(`Listo, de la ${from} a la ${version}. Para volver: mc-panel rollback`);
  if (hasAccounts()) admin("--if-missing");
}

const ADMIN_SCRIPT = "scripts/admin-link.ts";
/** Si la versión que está en esa carpeta tiene cuentas: las primeras no tenían. */
const hasAccounts = (files = CURRENT) => existsSync(join(files, ADMIN_SCRIPT));

/** Una versión sin cuentas pide una sola contraseña, la misma para todos: con eso no se abre a internet. */
function checkAccounts(version: string, files: string, url: string) {
  if (url && !hasAccounts(files)) fail(`La ${version} no tiene cuentas, y con una sola contraseña no se la puede abrir en ${url}. Elegí otra versión, o sacá PANEL_URL de ${join(CONFIG, "panel.env")} y cerrá esa dirección.`);
}

async function rollback() {
  const from = installedVersion();
  const version = versionAt(PREVIOUS) ?? fail("No hay una versión anterior guardada.");
  await switchTo(version, from);
  console.log(`Listo, de la ${from} a la ${version}. El historial y la configuración siguen igual.`);
  // Desinstalar lo hace el comando de la versión que quedó, y ese no sabe que hay una carpeta de cuentas.
  if (!hasAccounts()) console.log(`La ${version} no usa cuentas. Las que hay quedan guardadas en ${ACCOUNTS}: si vas a desinstalar, primero volvé a actualizar, o borrá esa carpeta a mano.`);
}

/** Da el enlace con el usuario del panel, que es el único que entra en la base de cuentas. */
function admin(...options: string[]) {
  const { HOST, PORT, PANEL_URL } = panelAddress();
  if (!hasAccounts()) fail(`La ${installedVersion()} no tiene cuentas.`);
  run("runuser", ["-u", PANEL, "--", "env", `PANEL_ACCOUNTS=${ACCOUNTS}/accounts.sqlite`, `HOST=${HOST}`, `PORT=${PORT}`, `PANEL_URL=${PANEL_URL}`, nodePath(), join(CURRENT, ADMIN_SCRIPT), ...options], { stdio: ["ignore", "inherit", "inherit"] });
}

async function uninstall(yes: boolean) {
  if (!yes) {
    if (!process.stdin.isTTY) throw new Problem("Para desinstalar sin preguntar: mc-panel uninstall --yes");
    const answer = await ask("Se borra el panel, con su configuración, sus cuentas y su historial. El server de Minecraft no se toca. ¿Seguir? (si/no) ");
    if (!YES.test(answer)) return console.log("No se tocó nada.");
  }
  // El agente corre con el usuario de Docker.
  const user = works("grep", "-qx", "AGENT_MODE=docker", join(CONFIG, "agent.env")) ? systemctl("show", "--property=User", "--value", AGENT).trim() : null;
  removeEverything();
  console.log("Listo, el panel ya no está. Lo que dijeron sus servicios sigue en el registro del sistema, hasta que se borre solo.");
  if (user) console.log(`El server sigue como estaba, en el contenedor ${CONTAINER} del usuario ${user}. Para apagarlo, con ese usuario: docker stop ${CONTAINER}`);
}

/** Sirve también para una instalación cortada por la mitad: lo que falta se saltea. */
function removeEverything() {
  for (const name of [PANEL, AGENT]) {
    const unit = join(UNITS, `${name}.service`);
    if (!existsSync(unit)) continue;
    systemctl("disable", "--now", "--quiet", name);
    rmSync(unit);
  }
  for (const path of [...LOCAL_CONFIG, COMMAND, LIB, CONFIG, DATA, ACCOUNTS]) rmSync(path, { recursive: true, force: true });
  systemctl("daemon-reload");
  for (const name of [PANEL, AGENT]) works("systemctl", "reset-failed", name);
  // Primero el agente: el grupo es del panel, y no se puede borrar mientras lo use otro.
  for (const user of [AGENT, PANEL]) if (works("id", user)) run("userdel", [user]);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dir: { type: "string" }, "docker-user": { type: "string" }, service: { type: "string" }, memory: { type: "string" }, manage: { type: "boolean" }, "game-port": { type: "string" }, host: { type: "string" }, port: { type: "string" }, url: { type: "string" },
      yes: { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, version, ...extra] = positionals;
  const takesVersion = command === "install" || command === "update";
  if (values.help || command === undefined || extra.length > 0 || (version !== undefined && !takesVersion)) return console.log(HELP);
  const { yes, help, manage, ...answers } = values;
  if (!["install", "update", "rollback", "admin", "uninstall"].includes(command)) fail(`No existe "${command}".\n\n${HELP}`);
  if (process.getuid?.() !== 0) fail("Hay que correrlo como root.");
  // Lo que se instala lo tienen que poder leer los dos usuarios, tenga root la máscara que tenga.
  process.umask(0o022);
  if (command === "install") await install(version, { ...answers, ...(manage && { manage: "si" }) });
  else if (command === "update") await update(version);
  else if (command === "rollback") await rollback();
  else if (command === "admin") {
    installedVersion();
    admin();
  } else await uninstall(yes);
}

try {
  await main();
} catch (error) {
  const { code } = error as NodeJS.ErrnoException;
  if (error instanceof Problem || code?.startsWith("ERR_PARSE_ARGS")) console.error((error as Error).message);
  else console.error(error);
  process.exit(1);
}
