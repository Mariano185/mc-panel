// Sigue la guía de mudanza de punta a punta, ida y vuelta, entre dos máquinas recién hechas: la vieja con el panel publicado
// y su server en systemd, y la nueva con Docker. Solo para la máquina de CI, después de "npm run package".
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { JAVA_IMAGE } from "../agent/container-template.ts";
import { buildFakeServer } from "../container-test/fake-server.ts";
import { submit } from "../test/browser.ts";
import { docker, followGuide, type Machine, OUTSIDE, prepareMachines, startMachine, stepsOf } from "./machine.ts";
import { openPanel, panelAt } from "./panel.ts";
import { startReleases } from "./releases.ts";

const [OLD_VERSION, NEW_VERSION] = ["v0.2.0", "v99.0.0"];
const [OLD_IP, NEW_IP] = ["10.77.0.20", "10.77.0.21"];
const REST = "--game-port 25565 --port 4321 --host";

const cleanups: (() => unknown)[] = [];
let old: Machine;
let fresh: Machine;
let oldPanel: ReturnType<typeof panelAt>;
let newPanel: ReturnType<typeof panelAt>;
/** Cuándo se prendió en la nueva. */
let newStart: number;

/** El bloque de la guía que está en ese lugar de esa parte. */
const step = (title: string, position = 0) => stepsOf("docs/mudanza.md", title)[position]!.script;

/** Lo que en la guía es un scp. */
async function send(name: string, from: Machine, to: Machine) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  await docker("cp", `${from.name}:/srv/${name}`, dir);
  await to.put(join(dir, name), "/srv/");
  rmSync(dir, { recursive: true });
}

before(async () => {
  assert.ok(process.env.CI, "solo en la máquina de CI");
  cleanups.push(await prepareMachines());
  const releases = await startReleases(OUTSIDE, NEW_VERSION);
  cleanups.push(releases.close);
  releases.publish(NEW_VERSION);
  const env = { MC_PANEL_RELEASES: releases.url };
  for (const machine of [old, fresh] = await Promise.all([startMachine("mc-panel-vieja", OLD_IP, env), startMachine("mc-panel-nueva", NEW_IP, env)])) cleanups.push(machine.remove);

  const work = mkdtempSync(join(tmpdir(), "mc-panel-"));
  // Lo que dejan los contenedores es de root: se borra desde uno.
  cleanups.push(() => rmSync(work, { recursive: true, force: true }), () => docker("run", "--rm", "--volume", `${work}:/w`, JAVA_IMAGE, "sh", "-c", "rm -rf /w/*"));
  const server = join(work, "server");
  mkdirSync(join(server, "world"), { recursive: true });
  await buildFakeServer(server, docker);
  writeFileSync(join(server, "server.properties"), "server-port=25565\nserver-ip=0.0.0.0\n");
  writeFileSync(join(server, "world/mundo.txt"), "de la vieja\n");
  await old.put(server, "/srv/server");
  // Java, de la misma imagen que usa Docker.
  await docker("run", "--rm", "--volume", `${work}:/w`, JAVA_IMAGE, "sh", "-c", "cp -r $JAVA_HOME /w/java");
  await old.put(join(work, "java"), "/usr/local/java");
  writeFileSync(join(work, "minecraft.service"), "[Service]\nWorkingDirectory=/srv/server\nExecStart=/usr/local/java/bin/java -jar paper.jar\nSuccessExitStatus=143\nRestart=always\n[Install]\nWantedBy=multi-user.target\n");
  await old.put(join(work, "minecraft.service"), "/etc/systemd/system/minecraft.service");
  await old.put(await releases.fetch(OLD_VERSION), "/srv/mc-panel.ts");
  await old.run("chown -R root: /srv; systemctl daemon-reload; systemctl enable --now minecraft.service");
  oldPanel = await openPanel(await old.run(`node mc-panel.ts install ${OLD_VERSION} --dir /srv/server --service minecraft.service ${REST} ${OLD_IP}`));
  await oldPanel.reaches("running");
  // Para que en la bitácora haya algo de la vieja.
  await old.run("systemctl restart minecraft.service");
  await oldPanel.until("activity.list", (items) => items.some(({ kind }: { kind: string }) => kind === "started"));

  await fresh.put("release/mc-panel.ts", "/srv/mc-panel.ts");
  for (const part of ["1. ", "2. ", "3. "]) await followGuide(fresh, part);
});

after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

/** Cuándo se prendió cada vez, según la bitácora, de la más vieja a la última. */
const starts = async (panel: typeof oldPanel) => ((await panel.ask("activity.list")) as { kind: string; at: number }[]).filter(({ kind }) => kind === "started").map(({ at }) => at);

test("la guía de mudanza lleva el server, el historial y las cuentas, y deja el viejo como estaba", async () => {
  const [firstStart] = await starts(oldPanel);
  await old.run(step("1. "));
  await old.run(step("2. "));
  await send("mudanza.tar.gz", old, fresh);
  await fresh.run(step("3. "));
  await fresh.run(`${step("4. ").trim()} ${REST} ${NEW_IP}`);
  await fresh.run(step("5. "));

  // La misma sesión de antes: vino con las cuentas.
  newPanel = panelAt(`http://${NEW_IP}:4321`, oldPanel.cookie);
  await newPanel.reaches("stopped");
  await newPanel.ask("server.start");
  await newPanel.reaches("running");
  assert.equal((await starts(newPanel))[0], firstStart);
  assert.equal(await fresh.run("cat /home/minecraft/server/world/mundo.txt"), "de la vieja");

  newStart = (await starts(newPanel)).at(-1)!;
  await fresh.run(step("7. "));
  let answer: string | undefined;
  for (let i = 0; i < 30 && answer === undefined; i++) {
    await sleep(500);
    answer = await submit(`http://${NEW_IP}:4321/login`, {}).then(({ body }) => body, () => undefined);
  }
  assert.equal(answer, "Abrí el panel desde https://panel.example.com.");

  // El viejo sigue entero y no se prende solo, ni al reiniciar la máquina.
  await old.reboot();
  assert.equal(await old.run("systemctl is-active minecraft.service mc-panel mc-panel-agent || true"), "inactive\ninactive\ninactive");
  assert.equal(await old.run("cat /srv/server/world/mundo.txt"), "de la vieja");
});

test("se puede volver a la vieja, sin lo jugado en la nueva o con eso", async () => {
  await fresh.run("echo de la nueva >> /home/minecraft/server/world/mundo.txt");
  await fresh.run(step("Volver atrás\n"));
  await fresh.reboot();
  assert.match(await fresh.run("DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock docker inspect --format '{{.State.Running}}' mc-panel-server", "minecraft"), /false/);

  await old.run(step("Volver atrás\n", 1));
  await oldPanel.reaches("running");
  assert.ok(!(await starts(oldPanel)).includes(newStart));
  assert.equal(await old.run("cat /srv/server/world/mundo.txt"), "de la vieja");

  await old.run(step("1. "));
  await fresh.run(step("Volver atrás con lo jugado"));
  await send("vuelta.tar.gz", fresh, old);
  await old.run(step("Volver atrás con lo jugado", 1));
  await oldPanel.reaches("running");
  assert.ok((await starts(oldPanel)).includes(newStart));
  assert.equal(await old.run("cat /srv/server/world/mundo.txt"), "de la vieja\nde la nueva");
  assert.equal(await old.run("cat /srv/server-antes/world/mundo.txt"), "de la vieja");
});
