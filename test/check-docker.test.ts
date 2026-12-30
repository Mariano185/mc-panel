import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { freePort } from "../scripts/free-port.ts";
import { container, startFakeDocker } from "./fake-docker.ts";

/** Una máquina de mentira donde todo está bien, y lo que dice la comprobación. */
async function machine(t: TestContext) {
  const docker = await startFakeDocker(t);
  const root = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [programs, dir, port] = [join(root, "programs"), join(root, "server"), await freePort()];
  mkdirSync(programs);
  mkdirSync(dir);
  const properties = (text: string) => writeFileSync(join(dir, "server.properties"), text);
  properties(`server-port=${port}\nserver-ip=\n`);
  writeFileSync(join(dir, "paper.jar"), "");
  /** Lo que contesta un programa del sistema según lo que se le pregunte. Si no se dice, falla. */
  const answers = (program: string, replies: Record<string, string>) =>
    writeFileSync(join(programs, program), ["#!/bin/sh", 'case "$*" in', ...Object.entries(replies).map(([asked, reply]) => `*${asked}*) echo "${reply}";;`), "*) exit 1;;", "esac", ""].join("\n"), { mode: 0o755 });
  answers("loginctl", { Linger: "yes" });
  answers("systemctl", { "is-enabled": "enabled", TimeoutStopUSec: "11min" });
  return {
    docker,
    answers, dir, port, properties,
    check: (folder = dir) =>
      new Promise<{ code: number; output: string }>((resolve) => {
        const child = execFile(process.execPath, ["scripts/check-docker.ts", "--dir", folder, "--port", String(port), "--container", "server-de-prueba", "--memory", "4G"], { env: { ...process.env, DOCKER_SOCKET: docker.socketPath, PATH: `${programs}:${process.env.PATH}` } }, (_, stdout, stderr) =>
          resolve({ code: child.exitCode!, output: stdout + stderr }));
      }),
  };
}

test("si está todo, no dice nada", async (t) => {
  const { check } = await machine(t);
  assert.deepEqual(await check(), { code: 0, output: "" });
});

test("si al prender o apagar la máquina el server no quedaría bien, dice cómo arreglarlo", async (t) => {
  const { answers, check } = await machine(t);
  answers("loginctl", { Linger: "no" });
  assert.match((await check()).output, /loginctl enable-linger/);
  // Si nunca entró, no contesta nada.
  answers("loginctl", {});
  answers("systemctl", { "is-enabled": "disabled", TimeoutStopUSec: "2min" });
  const { code, output } = await check();
  assert.equal(code, 1);
  assert.match(output, /loginctl enable-linger[^]*systemctl --user enable docker[^]*TimeoutStopSec=11min/);
  answers("loginctl", { Linger: "yes" });
  answers("systemctl", { "is-enabled": "enabled", TimeoutStopUSec: "infinity" });
  assert.equal((await check()).code, 0);
});

test("si a la carpeta del server le falta algo, dice todo junto", async (t) => {
  const { answers, dir, port, properties, check } = await machine(t);
  properties("server-ip=192.0.2.7\n");
  rmSync(join(dir, "paper.jar"));
  answers("find", { [dir]: `${dir}/world` });
  const { code, output } = await check();
  assert.equal(code, 1);
  assert.match(output, new RegExp(`el puerto del juego es 25565, y no ${port}\\.`));
  assert.match(output, /server-ip tiene que quedar vacío/);
  assert.match(output, /Falta \S+paper\.jar/);
  assert.match(output, /world no es de [^]*chown -R/);
  answers("find", {});
  assert.match((await check()).output, /No se pudo revisar de quién son/);
  rmSync(join(dir, "server.properties"));
  assert.match((await check()).output, /no puede leer \S+server\.properties\. .*chown -R/);
});

test("el nombre de un archivo del server no puede cambiar lo que muestra la terminal", async (t) => {
  const { answers, dir, check } = await machine(t);
  answers("find", { [dir]: `${dir}/malo\x1b[2J` });
  const { output } = await check();
  assert.match(output, /malo\?\[2J no es de/);
  assert.ok(!output.includes("\x1b"));
});

test("la carpeta del server no puede ser la personal del usuario, ni una de más arriba", async (t) => {
  const { check } = await machine(t);
  const { homedir } = userInfo();
  for (const dir of [homedir, join(homedir, ".."), "/"]) assert.match((await check(dir)).output, /no puede ser la carpeta personal/, dir);
});

test("si el puerto está ocupado, o el contenedor es de otro server, lo dice", async (t) => {
  const { docker, dir, port, check } = await machine(t);
  const other = createServer().listen(port);
  assert.match((await check()).output, /puerto \d+ ya lo usa otro programa/);
  // El de una instalación anterior puede estar prendido.
  const own = { ...container("prendido")!, Config: { OpenStdin: true, StdinOnce: false, Cmd: ["-Xmx4G", "-jar", "paper.jar"] }, Mounts: [{ Source: dir }], HostConfig: { PortBindings: { [`${port}/tcp`]: [] } } };
  docker.container = own;
  assert.equal((await check()).code, 0);
  other.close();
  for (const change of [{ Mounts: [{ Source: "/srv/otro" }] }, { HostConfig: { PortBindings: {} } }, { Config: { ...own.Config, Cmd: ["-Xmx2G"] } }]) {
    docker.container = { ...own, ...change };
    assert.match((await check()).output, /Ya hay un contenedor server-de-prueba[^]*docker rm server-de-prueba/);
  }
});

test("si el server no ve la IP de quien entra, lo dice", async (t) => {
  const { docker, check } = await machine(t);
  docker.seenAs = "172.17.0.1";
  const { code, output } = await check();
  assert.equal(code, 1);
  assert.match(output, /a todos con 172\.17\.0\.1/);
  docker.seenAs = "";
  assert.match((await check()).output, /No se pudo entrar a un contenedor de prueba/);
  // Los contenedores de prueba se apagan, y Docker los borra solo.
  assert.equal(docker.others.size, 0);
  assert.ok(docker.created.length === 2 && docker.created.every(({ HostConfig }) => HostConfig.AutoRemove));
});

test("si falta la imagen de Java la baja, y si no puede lo dice", async (t) => {
  const { docker, check } = await machine(t);
  docker.images = false;
  assert.deepEqual(await check(), { code: 0, output: "Bajando la imagen de Java\n" });
  docker.images = false;
  docker.pullProblem = "no hay lugar en el disco";
  const { code, output } = await check();
  assert.equal(code, 1);
  assert.match(output, /- No se pudo probar con un contenedor: .*no hay lugar en el disco/);
});

test("con un Docker que no sirve, dice cuál es el problema y dónde está cómo arreglarlo", async (t) => {
  const { docker, check } = await machine(t);
  const fails = async (problem: RegExp) => {
    const { code, output } = await check();
    assert.equal(code, 1);
    assert.match(output, problem);
    assert.match(output, /docs\/docker\.md/);
  };
  docker.rootless = false;
  await fails(/corre con root/);
  // Lo que contesta Docker 24 a la versión de la API que usa el agente.
  docker.answer = (_, response) => void response.writeHead(400).end('{"message":"client version 1.44 is too new. Maximum supported API version is 1.43"}\n');
  await fails(/hace falta la versión 25/);
  await docker.close();
  await fails(/No hay un Docker sin root andando/);
  await docker.open();
});
