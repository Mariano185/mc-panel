import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { startFakeDocker } from "./fake-docker.ts";

/** Una máquina de mentira donde todo está bien, y lo que dice la comprobación. */
async function machine(t: TestContext) {
  const docker = await startFakeDocker(t);
  const programs = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(programs, { recursive: true, force: true }));
  /** Lo que contesta un programa del sistema según lo que se le pregunte. Si no se dice, falla. */
  const answers = (program: string, replies: Record<string, string>) =>
    writeFileSync(join(programs, program), ["#!/bin/sh", 'case "$*" in', ...Object.entries(replies).map(([asked, reply]) => `*${asked}*) echo "${reply}";;`), "*) exit 1;;", "esac", ""].join("\n"), { mode: 0o755 });
  answers("loginctl", { Linger: "yes" });
  answers("systemctl", { "is-enabled": "enabled", TimeoutStopUSec: "11min" });
  return {
    docker,
    answers,
    check: () =>
      new Promise<{ code: number; output: string }>((resolve) => {
        const child = execFile(process.execPath, ["scripts/check-docker.ts"], { env: { ...process.env, DOCKER_SOCKET: docker.socketPath, PATH: `${programs}:${process.env.PATH}` } }, (_, stdout, stderr) =>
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
