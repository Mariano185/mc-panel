// Instala el panel de verdad en esta máquina, lo cambia de versión y lo desinstala. Hay que correrlo como root en una
// máquina descartable con systemd, después de "npm run package". Con "npm test" no corre.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { turnOnCode } from "../test/panel.ts";

const SERVER = "mc-panel-test-server.service";
/** Privada y en la casa de root, como la de un server que corre con ese usuario. */
const SERVER_DIR = "/root/mc-panel-test-server";
const UNIT = join("/run/systemd/system", SERVER);
const NAME = "Ada_1";
const PASSWORD = "una clave de prueba";
const HISTORY = "/var/lib/mc-panel/history.sqlite";
const ACCOUNTS = "/var/lib/mc-panel-accounts/accounts.sqlite";
const REAL_VERSION = `v${(JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version}`;
/** La última publicada antes de las cuentas. Se prueba la verdadera, bajada de GitHub. */
const BEFORE_ACCOUNTS = "v0.1.0";
/** Versiones inventadas a partir de la verdadera. */
const NEXT = "v99.0.0";
const BROKEN = "v99.0.1";
const TAMPERED = "v99.0.2";

const work = mkdtempSync(join(tmpdir(), "mc-panel-install-"));
let releases = "";
let panelPort = 0;
let gamePort = "";
let untouched: string[] = [];
const cleanups: (() => void)[] = [() => rmSync(work, { recursive: true, force: true })];

const output = (program: string, ...args: string[]) => execFileSync(program, args, { encoding: "utf8" }).trim();
const property = (service: string, name: string) => output("systemctl", "show", `--property=${name}`, "--value", service);
const mainPid = (service: string) => property(service, "MainPID");
const as = (user: string, ...command: string[]) => spawnSync("runuser", ["-u", user, "--", ...command], { encoding: "utf8" });

/** Corre el comando como lo haría una persona. No se queda esperando: las versiones se las da este mismo proceso. */
async function command(program: string, ...args: string[]) {
  const child = promisify(execFile)(program, args, { env: { ...process.env, MC_PANEL_RELEASES: releases } });
  child.child.stdin!.end(`${PASSWORD}\n`);
  return child.then(({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }), ({ code, stdout, stderr }) => ({ code: code as number, output: `${stdout}${stderr}` }));
}
const mcPanel = (...args: string[]) => command("/usr/local/bin/mc-panel", ...args);
const install = (options: Record<string, string> = {}, ...more: string[]) => installWith("release/mc-panel.ts", options, ...more);
const installWith = (script: string, options: Record<string, string> = {}, ...more: string[]) => {
  const all = { dir: SERVER_DIR, service: SERVER, "game-port": gamePort, host: "127.0.0.1", port: String(panelPort), ...options };
  return command(resolve(script), "install", ...more, ...Object.entries(all).flatMap(([name, value]) => [`--${name}`, value]));
};

/** Lo que una instalación podría dejar: archivos, usuarios y servicios. */
function machine(): string[] {
  const files = output("find", "/etc", "/usr/local", "/run/systemd/system", "-maxdepth", "4", "-not", "-name", "*-", "-not", "-name", "ld.so.cache", "-printf", "%p %M %u:%g %l\n");
  const data = readdirSync("/var/lib").sort().join("\n");
  const users = ["/etc/passwd", "/etc/group", "/etc/shadow", "/etc/gshadow"].map((path) => readFileSync(path, "utf8"));
  // Las pasajeras (`transient`) las crea la máquina mientras trabaja y no dejan archivo.
  const units = output("systemctl", "list-unit-files", "--no-legend", "--no-pager").split("\n").filter((line) => !/\stransient\s/.test(line)).join("\n");
  return [...files.split("\n").sort(), data, ...users, units, output("systemctl", "is-active", SERVER)].flatMap((text) => text.split("\n"));
}

/** Falla mostrando solo lo que cambió: la lista entera no entra en el registro. */
function assertUntouched(when: string) {
  const now = machine();
  assert.deepEqual({ quedó: now.filter((line) => !untouched.includes(line)), falta: untouched.filter((line) => !now.includes(line)) }, { quedó: [], falta: [] }, when);
}

function publish(version: string, change: (dir: string) => void = () => {}, spoil = false) {
  const dir = join(work, `contenido-${version}`);
  mkdirSync(dir);
  output("tar", "-xzf", `release/mc-panel-${REAL_VERSION}.tar.gz`, "-C", dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(dir, "package.json"), "utf8")), version: version.slice(1) }));
  change(dir);
  const [folder, name] = [join(work, "download", version), `mc-panel-${version}.tar.gz`];
  mkdirSync(folder, { recursive: true });
  output("tar", "-czf", join(folder, name), "-C", dir, ".");
  const sum = createHash("sha256").update(readFileSync(join(folder, name))).digest("hex");
  writeFileSync(join(folder, "SHA256SUMS"), `${sum}  ${name}\n`);
  if (spoil) output("tar", "-czf", join(folder, name), "-C", dir, "package.json");
}

/** Manda un formulario del panel con el nombre y la contraseña. La versión de antes de las cuentas no le hace caso al nombre. */
function submit(url: string) {
  return fetch(url, { method: "POST", redirect: "manual", headers: { origin: new URL(url).origin }, body: new URLSearchParams({ name: NAME, password: PASSWORD }) });
}

/** La sesión del admin. Se guarda porque cada código sirve una sola vez, y acá se entra más seguido de lo que cambian. */
let session: string | undefined;

/** Crea la cuenta de admin con el enlace que mostró un comando, y le activa el código. */
async function createAdmin(output: string) {
  const link = new RegExp(`http://127\\.0\\.0\\.1:${panelPort}/invitacion/[\\w-]{43}`).exec(output)?.[0] ?? assert.fail(output);
  const created = await submit(link);
  assert.equal(created.status, 303);
  session = created.headers.get("set-cookie")!.split(";")[0]!;
  await turnOnCode(`http://127.0.0.1:${panelPort}`, session, PASSWORD);
}

/** La cookie para mirar el panel. La versión de antes de las cuentas pide solo la contraseña. */
async function login() {
  if (`v${versionInUse()}` !== BEFORE_ACCOUNTS) return session ?? assert.fail("falta crear la cuenta");
  const response = await submit(`http://127.0.0.1:${panelPort}/login`);
  return response.headers.get("set-cookie")?.split(";")[0] ?? assert.fail(`No dejó entrar: ${response.status}`);
}

/** El primer aviso en vivo de ese tipo. */
async function nextEvent(type: string) {
  const path = `v${versionInUse()}` === BEFORE_ACCOUNTS ? "/api/events" : "/api/servers/1/events";
  const response = await fetch(`http://127.0.0.1:${panelPort}${path}`, { headers: { cookie: await login() }, signal: AbortSignal.timeout(20_000) });
  let text = "";
  for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
    text += chunk;
    const found = text.split("\n\n").slice(0, -1).find((event) => event.includes(`"type":"${type}"`));
    if (found) return found;
  }
  return assert.fail(`No llegó ${type}`);
}

/** Guarda en el historial un minuto inventado, de hace una hora y con 7 jugadores. */
function saveMinute(): number {
  const at = Math.floor(Date.now() / 60_000) * 60_000 - 3_600_000;
  const db = new DatabaseSync(HISTORY);
  db.prepare("INSERT OR REPLACE INTO samples VALUES (?, 20, 1024, 10, 7)").run(at);
  db.close();
  return at;
}

function savedPlayers(at: number): number | undefined {
  const db = new DatabaseSync(HISTORY, { readOnly: true });
  const row = db.prepare("SELECT players FROM samples WHERE at = ?").get(at) as { players: number } | undefined;
  db.close();
  return row?.players;
}

const versionInUse = () => (JSON.parse(readFileSync("/usr/local/lib/mc-panel/current/package.json", "utf8")) as { version: string }).version;

async function waitFor(what: string, isReady: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 60; i++) {
    if (await isReady()) return;
    await sleep(500);
  }
  assert.fail(`No pasó a tiempo: ${what}`);
}

before(async () => {
  assert.equal(process.getuid!(), 0, "hay que correrlo como root");
  assert.ok(!existsSync("/usr/local/lib/mc-panel"), "el panel ya está instalado en esta máquina");
  cpSync("agent/samples/server", SERVER_DIR, { recursive: true });
  cleanups.push(() => rmSync(SERVER_DIR, { recursive: true, force: true }));
  mkdirSync(join(SERVER_DIR, "logs"));
  cpSync("agent/samples/paper-log.txt", join(SERVER_DIR, "logs/latest.log"));
  output("chmod", "700", SERVER_DIR);
  const portFile = join(work, "port");
  mkdirSync("/run/systemd/system", { recursive: true });
  writeFileSync(UNIT, `[Service]\nExecStart=${process.execPath} ${resolve("install-test/fake-server.ts")} ${portFile}\n`);
  output("systemctl", "daemon-reload");
  output("systemctl", "start", SERVER);
  cleanups.push(() => {
    spawnSync("systemctl", ["stop", SERVER]);
    rmSync(UNIT, { force: true });
    spawnSync("systemctl", ["daemon-reload"]);
  });
  await waitFor("el server de mentira arranca", () => existsSync(portFile) && readFileSync(portFile, "utf8") !== "");
  gamePort = readFileSync(portFile, "utf8");

  cpSync("release", join(work, "download", REAL_VERSION), { recursive: true });
  const old = join(work, "download", BEFORE_ACCOUNTS);
  mkdirSync(old);
  for (const name of ["mc-panel.ts", `mc-panel-${BEFORE_ACCOUNTS}.tar.gz`, "SHA256SUMS"]) {
    const response = await fetch(`https://github.com/Mariano185/mc-panel/releases/download/${BEFORE_ACCOUNTS}/${name}`);
    assert.ok(response.ok, `${name}: ${response.status}`);
    writeFileSync(join(old, name), Buffer.from(await response.arrayBuffer()), { mode: 0o755 });
  }
  publish(NEXT);
  publish(BROKEN, (dir) => writeFileSync(join(dir, "agent/main.ts"), 'throw new Error("esta versión no anda");'));
  publish(TAMPERED, undefined, true);
  const site = createHttpServer((request, response) => {
    if (request.url === "/latest") return void response.writeHead(302, { location: `${releases}/tag/${REAL_VERSION}` }).end();
    const path = join(work, request.url!);
    if (!existsSync(path)) return void response.writeHead(404).end();
    response.end(readFileSync(path));
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  releases = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  cleanups.push(() => site.close());

  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  panelPort = (probe.address() as AddressInfo).port;
  await new Promise((done) => probe.close(done));
  untouched = machine();
});

after(() => {
  if (existsSync("/usr/local/bin/mc-panel")) spawnSync("/usr/local/bin/mc-panel", ["uninstall", "--yes"], { stdio: "inherit" });
  for (const cleanup of cleanups.reverse()) cleanup();
});

test("con algo mal no se instala, y no queda nada a medias", async () => {
  for (const [options, version, message] of [
    [{ dir: "/root/no-existe" }, [], /server\.properties/],
    [{ dir: `${SERVER_DIR} ` }, [], /sin espacios/],
    [{ service: "no-existe.service" }, [], /no existe/],
    [{ host: "0.0.0.0" }, [], /red de casa/],
    [{ port: "99999" }, [], /puerto/],
    [{ port: gamePort }, [], /ya lo use otro/],
    [{ url: "http://panel.example.com" }, [], /con https/],
    [{ url: "https://panel.example.com/a" }, [], /con https/],
    [{}, ["v0.0.0"], /404/],
    [{}, ["../v1"], /no es una versión/],
    [{}, [TAMPERED], /no coincide con su suma/],
    [{ url: "https://panel.example.com" }, [BEFORE_ACCOUNTS], /no tiene cuentas/],
    // Pasa todos los controles, y recién al arrancar se ve que no anda.
    [{}, [BROKEN], /mc-panel-agent no quedó andando/],
  ] as [Record<string, string>, string[], RegExp][]) {
    const result = await install(options, ...version);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, message);
    assertUntouched(`después de ${JSON.stringify(options)} ${version}`);
  }
});

test("se instala, y muestra el server en solo lectura", async () => {
  const result = await install();
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, new RegExp(`${REAL_VERSION}: http://127.0.0.1:${panelPort}`));
  // Una de dos: o el filtro de direcciones anda, o se avisa que no.
  const blocked = spawnSync("systemd-run", ["--quiet", "--wait", "--collect", "--property=IPAddressDeny=any", "bash", "-c", `: < /dev/tcp/127.0.0.1/${panelPort}`]).status !== 0;
  assert.equal(result.output.includes("Aviso: en esta máquina systemd no puede limitar"), !blocked, result.output);
  await createAdmin(result.output);
  const snapshot = await nextEvent("snapshot");
  assert.match(snapshot, /"playersOnline":2/);
  assert.match(snapshot, /"readOnly":true/);
  assert.match(snapshot, /MateAmargo/);
  // Son los que se prenden con la máquina.
  for (const service of ["mc-panel", "mc-panel-agent"]) assert.equal(output("systemctl", "is-enabled", service), "enabled");
  assert.match((await install()).output, /Ya está instalada/);
  assert.match((await mcPanel("rollback")).output, /No hay una versión anterior/);
});

test("ninguno de los dos corre como root, y el panel no ve el server ni maneja servicios", () => {
  assert.equal(property("mc-panel", "User"), "mc-panel");
  assert.equal(property("mc-panel-agent", "User"), "mc-panel-agent");
  for (const path of [join(SERVER_DIR, "server.properties"), "/etc/mc-panel/panel.env", "/etc/mc-panel/agent.env", HISTORY]) {
    assert.ok(existsSync(path), path);
    assert.match(as("mc-panel", "cat", path).stderr, /Permission denied/, path);
  }
  for (const user of ["mc-panel", "mc-panel-agent"]) {
    for (const service of [SERVER, "mc-panel"]) {
      const pid = mainPid(service);
      assert.notEqual(as(user, "systemctl", "--no-ask-password", "stop", service).status, 0);
      assert.equal(mainPid(service), pid, `${user} pudo con ${service}`);
    }
  }
});

test("el agente no puede escribir en la carpeta del server, ni ver las cuentas o el resto de la casa de root", () => {
  // Desde lo que ve el agente, y con todos los permisos de root.
  const inAgent = (...command: string[]) => spawnSync("nsenter", ["--target", mainPid("mc-panel-agent"), "--mount", "--", ...command], { encoding: "utf8" });
  assert.match(inAgent("touch", join(SERVER_DIR, "nuevo")).stderr, /Read-only file system/);
  assert.match(inAgent("touch", "/etc/nuevo").stderr, /Read-only file system/);
  assert.ok(existsSync(ACCOUNTS));
  assert.equal(inAgent("ls", "-A", dirname(ACCOUNTS)).stdout, "");
  assert.equal(inAgent("ls", "-A", "/root").stdout.trim(), "mc-panel-test-server");
});

test("ninguno de los dos puede dejar sin memoria a la máquina", () => {
  for (const service of ["mc-panel", "mc-panel-agent"]) {
    assert.equal(property(service, "MemoryMax"), String(512 * 1024 ** 2));
    assert.ok(Number(property(service, "MemoryCurrent")) < 256 * 1024 ** 2, property(service, "MemoryCurrent"));
  }
});

test("si se cae el agente, el panel lo dice y vuelve solo; si se cae el panel, el server no se entera", async () => {
  const server = mainPid(SERVER);
  output("systemctl", "stop", "mc-panel-agent");
  await nextEvent("agent_down");
  output("systemctl", "start", "mc-panel-agent");
  await nextEvent("snapshot");

  for (const service of ["mc-panel-agent", "mc-panel"]) {
    const pid = mainPid(service);
    output("kill", "-9", pid);
    await waitFor(`${service} vuelve solo`, () => !["0", pid].includes(mainPid(service)));
  }
  await waitFor("el panel contesta", () => fetch(`http://127.0.0.1:${panelPort}/login`).then(({ ok }) => ok, () => false));
  await nextEvent("snapshot");
  assert.equal(mainPid(SERVER), server);
});

test("desde la versión anterior a las cuentas se actualiza sin perder el historial, y se puede volver", async () => {
  await mcPanel("uninstall", "--yes");
  const installed = await installWith(join(work, "download", BEFORE_ACCOUNTS, "mc-panel.ts"), {}, BEFORE_ACCOUNTS);
  assert.equal(installed.code, 0, installed.output);
  const at = saveMinute();

  // La actualización la hace el comando de la versión vieja, que no sabe de cuentas.
  const updated = await mcPanel("update", REAL_VERSION);
  assert.equal(updated.code, 0, updated.output);
  assert.equal(savedPlayers(at), 7);
  await createAdmin((await mcPanel("admin")).output);
  await nextEvent("snapshot");

  const back = await mcPanel("rollback");
  assert.equal(back.code, 0, back.output);
  assert.equal(`v${versionInUse()}`, BEFORE_ACCOUNTS);
  assert.match(back.output, /no usa cuentas.*quedan guardadas/);
  assert.equal(savedPlayers(at), 7);
  await nextEvent("snapshot");

  const again = await mcPanel("update", REAL_VERSION);
  assert.equal(again.code, 0, again.output);
  await nextEvent("snapshot");
});

test("al actualizar y al volver atrás se conserva el historial, y el server no se toca", async () => {
  const server = mainPid(SERVER);
  const at = saveMinute();
  assert.match((await mcPanel("update")).output, /Ya está instalada/);

  const updated = await mcPanel("update", NEXT);
  assert.equal(updated.code, 0, updated.output);
  assert.equal(`v${versionInUse()}`, NEXT);
  assert.equal(savedPlayers(at), 7);

  const tampered = await mcPanel("update", TAMPERED);
  assert.equal(tampered.code, 1);
  assert.match(tampered.output, /no coincide con su suma/);
  const broken = await mcPanel("update", BROKEN);
  assert.equal(broken.code, 1);
  assert.match(broken.output, /esta versión no anda[^]*Se vuelve a la v99\.0\.0/);
  assert.equal(`v${versionInUse()}`, NEXT);
  assert.deepEqual(readdirSync("/usr/local/lib/mc-panel/versions").sort(), [REAL_VERSION, NEXT]);

  const back = await mcPanel("rollback");
  assert.equal(back.code, 0, back.output);
  assert.equal(`v${versionInUse()}`, REAL_VERSION);
  assert.equal(savedPlayers(at), 7);
  await nextEvent("snapshot");
  assert.equal(mainPid(SERVER), server);
});

test("desinstalar deja la máquina como estaba", async () => {
  const refused = await mcPanel("uninstall");
  assert.equal(refused.code, 1);
  assert.match(refused.output, /--yes/);
  const result = await mcPanel("uninstall", "--yes");
  assert.equal(result.code, 0, result.output);
  assertUntouched("después de desinstalar");
  assert.equal(existsSync("/run/mc-panel"), false);
});

test("con una dirección de afuera, los enlaces son con ella", async () => {
  const result = await install({ url: "https://panel.example.com" });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /quedó instalada la \S+: https:\/\/panel\.example\.com$/m);
  assert.match(result.output, /^https:\/\/panel\.example\.com\/invitacion\/[\w-]{43}$/m);
  assert.match((await mcPanel("admin")).output, /^https:\/\/panel\.example\.com\/invitacion\/[\w-]{43}$/m);
  // El panel también la sabe: entrando directo no se puede cambiar nada.
  assert.equal(await (await submit(`http://127.0.0.1:${panelPort}/login`)).text(), "Abrí el panel desde https://panel.example.com.");
});

test("con una dirección de afuera, no se pasa a una versión sin cuentas", async () => {
  const refused = await mcPanel("update", BEFORE_ACCOUNTS);
  assert.equal(refused.code, 1);
  assert.match(refused.output, /no tiene cuentas/);
  assert.equal(`v${versionInUse()}`, REAL_VERSION);
});
