// Instala el panel en una máquina recién hecha, con el server en un Docker sin root, y la reinicia. Las máquinas son
// contenedores con todos los permisos: solo para la máquina de CI, después de "npm run package".
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { buildFakeServer } from "../container-test/fake-server.ts";
import { docker, followGuide, type Machine, OUTSIDE, prepareMachines, startMachine } from "./machine.ts";
import { openPanel } from "./panel.ts";
import { startReleases } from "./releases.ts";

const PORT = 25565;
const DIR = "/home/minecraft/server";
const NEXT = "v99.0.0";
const IP = "10.77.0.10";

const cleanups: (() => unknown)[] = [];
let machine: Machine;
let panel: Awaited<ReturnType<typeof openPanel>>;

before(async () => {
  assert.ok(process.env.CI, "solo en la máquina de CI");
  cleanups.push(await prepareMachines());
  const releases = await startReleases(OUTSIDE);
  cleanups.push(releases.close);
  releases.publish(NEXT);
  machine = await startMachine("mc-panel-nueva", IP, { MC_PANEL_RELEASES: releases.url });
  cleanups.push(machine.remove);
  await machine.put("release/mc-panel.ts", "/srv/mc-panel.ts");
});

after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

const INSTALL = `node mc-panel.ts install --dir ${DIR} --game-port ${PORT} --host ${IP} --port 4321`;
const DOCKER = `${INSTALL} --docker-user minecraft --memory 128M`;

/** Deja el server de mentira en su carpeta. */
async function putServer() {
  const server = mkdtempSync(join(tmpdir(), "mc-panel-server-"));
  await buildFakeServer(server, docker);
  writeFileSync(join(server, "server.properties"), `server-port=${PORT}\n`);
  await machine.put(server, DIR);
  rmSync(server, { recursive: true, force: true });
}

/** Lo que sabe Docker del contenedor del server: si está prendido, y desde cuándo. */
const container = () => machine.run("DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock docker inspect --format '{{.State.Running}} {{.State.StartedAt}}' mc-panel-server", "minecraft");

async function refuses(command: string, ...problems: RegExp[]) {
  const { code, output } = await machine.try(command);
  assert.equal(code, 1, output);
  for (const problem of problems) assert.match(output, problem);
  assert.equal(await machine.run("ls -d /etc/mc-panel /usr/local/lib/mc-panel 2>/dev/null || getent passwd mc-panel || echo nada"), "nada");
}

test("con un Docker que no sirve no instala, y dice cómo arreglarlo", async () => {
  await followGuide(machine, "1. ");
  await putServer();

  await refuses(`${INSTALL} --docker-user root --memory 4G`, /no puede ser el de root/);
  await refuses(DOCKER, /esconde al server la IP.*con 172\.17\.0\.1/, /TimeoutStopSec=11min/, /chown -R minecraft:/, /docs\/docker\.md/);
  await refuses(`${DOCKER} --service minecraft.service`, /--service no va con --docker-user/);
});

test("con la máquina preparada como dice la guía, instala y maneja el server", async () => {
  for (const part of ["2. ", "3. ", "4. "]) await followGuide(machine, part);
  panel = await openPanel(await machine.run(`${DOCKER} --manage`));
  await panel.reaches("stopped");
  await panel.ask("server.start");
  await panel.reaches("running");
  await panel.ask("console.send", { command: "say hola" });
  await panel.until("console.history", (lines) => lines.some(({ text }: { text: string }) => text === "Comando: <say hola>"));
  await panel.ask("server.stop");
  await panel.reaches("stopped");
});

test("al server le llega la IP de quien entra desde otra máquina", async () => {
  await panel.ask("server.start");
  await panel.reaches("running");
  const log = `${DIR}/logs/latest.log`;
  // El agente también entra cada 2 segundos, y el server de mentira dice la IP del último: se insiste hasta que sea esta.
  for (let i = 0; i < 20 && !(await machine.run(`cat ${log}`)).includes(`MateAmargo[/${OUTSIDE}:`); i++) {
    await new Promise((resolve) => connect(PORT, IP).on("data", resolve).on("error", resolve).write("hola"));
    await panel.ask("console.send", { command: "entra MateAmargo" });
    await sleep(300);
  }
  assert.match(await machine.run(`grep logged ${log}`), new RegExp(`MateAmargo\\[/${OUTSIDE}:`));
});

test("el panel no puede leer la carpeta del server ni hablarle a Docker", async () => {
  // Aunque los permisos de los archivos dejaran.
  await machine.run("chmod a+x /home/minecraft; chmod -R a+rX /home/minecraft/server");
  const inside = (service: string, script: string) => machine.try(`nsenter --mount --target $(systemctl show --property MainPID --value ${service}) -- ${script}`);
  await machine.run(`runuser -u mc-panel -- cat ${DIR}/server.properties`);
  assert.match((await inside("mc-panel", `cat ${DIR}/server.properties`)).output, /No such file/);
  assert.equal((await inside("mc-panel", "ls -A /run/user")).output, "");
  const talk = `node -e 'require("net").connect("/run/user/'$(id -u minecraft)'/docker.sock").on("connect", () => console.log("entró")).on("error", ({ code }) => console.log(code))'`;
  assert.equal(await machine.run(`runuser -u mc-panel -- ${talk}`), "EACCES");
  assert.equal(await machine.run(`runuser -u minecraft -- ${talk.replace('console.log("entró")', '(console.log("entró"), process.exit())')}`), "entró");
  // El agente es el usuario de Docker, sin ningún permiso especial, y tampoco puede escribir en la carpeta.
  assert.equal(await machine.run("systemctl show --property User --value mc-panel-agent"), "minecraft");
  assert.match(await machine.run("cat /proc/$(systemctl show --property MainPID --value mc-panel-agent)/status"), /CapPrm:\s0+\nCapEff:\s0+\nCapBnd:\s0+\n/);
  assert.match((await inside("mc-panel-agent", `touch ${DIR}/nuevo`)).output, /Read-only file system/);
  assert.equal((await inside("mc-panel-agent", "ls -A /home /home/minecraft /root")).output, "/home:\nminecraft\n\n/home/minecraft:\nserver\n\n/root:\n");
});

test("desde el contenedor del server no se llega a lo que la máquina abre solo para ella", async () => {
  const listener = await machine.run(`systemd-run --quiet --collect --unit=solo-local $(which node) -e 'require("net").createServer((s) => s.end("entró")).listen(4999, "127.0.0.1")'; sleep 1; bash -c ': < /dev/tcp/127.0.0.1/4999' && echo abierto`);
  assert.equal(listener, "abierto");
  // 10.0.2.2 es la máquina de afuera en la red que usa un Docker sin root.
  const visit = `use IO::Socket::INET; for (qw(127.0.0.1 172.17.0.1 10.0.2.2 10.0.2.1)) { print "$_ " if IO::Socket::INET->new(PeerAddr => $_, PeerPort => 4999, Timeout => 3) }`;
  assert.equal(await machine.run(`DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock docker exec mc-panel-server perl -e '${visit}'`, "minecraft"), "");
  await machine.run("systemctl stop solo-local");
});

test("actualizar el panel y volver atrás no reinicia el server", async () => {
  const since = await container();
  assert.match(since, /^true /);
  await machine.run(`mc-panel update ${NEXT}`);
  await panel.reaches("running");
  await machine.run("mc-panel rollback");
  await panel.reaches("running");
  assert.equal(await container(), since);
});

test("al reiniciar la máquina vuelve todo, y el server solo si estaba prendido", async () => {
  const { since } = await panel.ask("server.status");
  await machine.reboot();
  const now = await panel.reaches("running");
  assert.ok(now.since > since);
  assert.equal(now.crashedAt, null);
  assert.equal(await machine.run(`grep -c "Listo, guardado" ${DIR}/logs/anterior.log`), "1");

  await panel.ask("server.stop");
  await panel.reaches("stopped");
  await machine.reboot();
  await panel.reaches("stopped");
  assert.match(await container(), /^false /);
});

test("desinstalar el panel no apaga ni borra el server, y se puede volver a instalar para solo mirarlo", async () => {
  await panel.ask("server.start");
  await panel.reaches("running");
  const since = await container();
  assert.match(await machine.run("mc-panel uninstall --yes"), /El server sigue como estaba.*mc-panel-server.*minecraft/);
  assert.equal(await container(), since);

  panel = await openPanel(await machine.run(DOCKER));
  await panel.reaches("running");
  await assert.rejects(panel.ask("server.stop"), /solo lectura/);
  assert.equal(await container(), since);
});
