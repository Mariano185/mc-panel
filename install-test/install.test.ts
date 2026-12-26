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

const SERVER = "mc-panel-test-server.service";
/** Privada y en la casa de root, como la de un server que corre con ese usuario. */
const SERVER_DIR = "/root/mc-panel-test-server";
const UNIT = join("/run/systemd/system", SERVER);
const PASSWORD = "una clave de prueba";
const HISTORY = "/var/lib/mc-panel/history.sqlite";
const ACCOUNTS = "/var/lib/mc-panel-accounts/accounts.sqlite";
const REAL_VERSION = `v${(JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version}`;
/** Versiones inventadas a partir de la verdadera. */
const NEXT = "v99.0.0";
const BROKEN = "v99.0.1";
const TAMPERED = "v99.0.2";

const work = mkdtempSync(join(tmpdir(), "mc-panel-install-"));
let releases = "";
let panelPort = 0;
let gamePort = "";
let untouched = "";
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
const install = (options: Record<string, string> = {}, ...more: string[]) => {
  const all = { dir: SERVER_DIR, service: SERVER, "game-port": gamePort, host: "127.0.0.1", port: String(panelPort), ...options };
  return command(resolve("release/mc-panel.ts"), "install", ...more, ...Object.entries(all).flatMap(([name, value]) => [`--${name}`, value]));
};

/** Lo que una instalación podría dejar: archivos, usuarios y servicios. */
function machine(): string {
  const files = output("find", "/etc", "/usr/local", "/run/systemd/system", "-maxdepth", "4", "-not", "-name", "*-", "-not", "-name", "ld.so.cache", "-printf", "%p %M %u:%g %l\n");
  const data = readdirSync("/var/lib").sort().join("\n");
  const users = ["/etc/passwd", "/etc/group", "/etc/shadow", "/etc/gshadow"].map((path) => readFileSync(path, "utf8"));
  const units = output("systemctl", "list-unit-files", "--no-legend", "--no-pager");
  return [...files.split("\n").sort(), data, ...users, units, output("systemctl", "is-active", SERVER)].join("\n");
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

async function login() {
  const url = `http://127.0.0.1:${panelPort}`;
  const response = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { origin: url }, body: new URLSearchParams({ password: PASSWORD }) });
  return response.headers.get("set-cookie")?.split(";")[0] ?? assert.fail(`No dejó entrar: ${response.status}`);
}

/** El primer aviso en vivo de ese tipo. */
async function nextEvent(type: string) {
  const response = await fetch(`http://127.0.0.1:${panelPort}/api/events`, { headers: { cookie: await login() }, signal: AbortSignal.timeout(20_000) });
  let text = "";
  for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
    text += chunk;
    const found = text.split("\n\n").slice(0, -1).find((event) => event.includes(`"type":"${type}"`));
    if (found) return found;
  }
  return assert.fail(`No llegó ${type}`);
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
    [{}, ["v0.0.0"], /404/],
    [{}, ["../v1"], /no es una versión/],
    // Ni siquiera llega a pedir la contraseña.
    [{}, [TAMPERED], /no coincide con su suma/],
    // Pasa todos los controles, y recién al arrancar se ve que no anda.
    [{}, [BROKEN], /mc-panel-agent no quedó andando/],
  ] as [Record<string, string>, string[], RegExp][]) {
    const result = await install(options, ...version);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, message);
    assert.equal(machine(), untouched, `quedó algo después de ${JSON.stringify(options)} ${version}`);
  }
});

test("se instala, y muestra el server en solo lectura", async () => {
  const result = await install();
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, new RegExp(`${REAL_VERSION}: http://127.0.0.1:${panelPort}`));
  // Una de dos: o el filtro de direcciones anda, o se avisa que no.
  const blocked = spawnSync("systemd-run", ["--quiet", "--wait", "--collect", "--property=IPAddressDeny=any", "bash", "-c", `: < /dev/tcp/127.0.0.1/${panelPort}`]).status !== 0;
  assert.equal(result.output.includes("Aviso: en esta máquina systemd no puede limitar"), !blocked, result.output);
  const snapshot = await nextEvent("snapshot");
  assert.match(snapshot, /"playersOnline":2/);
  assert.match(snapshot, /"readOnly":true/);
  assert.match(snapshot, /MateAmargo/);
  // Son los que se prenden con la máquina.
  for (const service of ["mc-panel", "mc-panel-agent"]) assert.equal(output("systemctl", "is-enabled", service), "enabled");
  assert.match((await install()).output, /Ya está instalada/);
  // La instalación ya ofrece el enlace del admin, y el comando da otro.
  for (const { output } of [result, await mcPanel("admin")]) assert.match(output, new RegExp(`http://127\\.0\\.0\\.1:${panelPort}/invitacion/[\\w-]{43}`));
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
  await waitFor("el panel contesta", () => login().then(() => true, () => false));
  await nextEvent("snapshot");
  assert.equal(mainPid(SERVER), server);
});

test("al actualizar y al volver atrás se conserva el historial, y el server no se toca", async () => {
  const server = mainPid(SERVER);
  const db = new DatabaseSync(HISTORY);
  // Un minuto inventado, de hace una hora.
  const at = Math.floor(Date.now() / 60_000) * 60_000 - 3_600_000;
  db.prepare("INSERT INTO samples VALUES (?, 20, 1024, 10, 7)").run(at);
  db.close();
  const kept = () => {
    const history = new DatabaseSync(HISTORY, { readOnly: true });
    const row = history.prepare("SELECT players FROM samples WHERE at = ?").get(at) as { players: number } | undefined;
    history.close();
    return row?.players;
  };

  assert.match((await mcPanel("rollback")).output, /No hay una versión anterior/);
  assert.match((await mcPanel("update")).output, /Ya está instalada/);

  const updated = await mcPanel("update", NEXT);
  assert.equal(updated.code, 0, updated.output);
  assert.equal(`v${versionInUse()}`, NEXT);
  assert.equal(kept(), 7);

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
  assert.equal(kept(), 7);
  await nextEvent("snapshot");
  assert.equal(mainPid(SERVER), server);
});

test("desinstalar deja la máquina como estaba", async () => {
  const refused = await mcPanel("uninstall");
  assert.equal(refused.code, 1);
  assert.match(refused.output, /--yes/);
  const result = await mcPanel("uninstall", "--yes");
  assert.equal(result.code, 0, result.output);
  assert.equal(machine(), untouched);
  assert.equal(existsSync("/run/mc-panel"), false);
});
