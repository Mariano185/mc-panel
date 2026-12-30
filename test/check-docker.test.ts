import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test, type TestContext } from "node:test";
import { startFakeDocker } from "./fake-docker.ts";

/** Una máquina de mentira donde todo está bien, y lo que dice la comprobación. */
async function machine(t: TestContext) {
  const docker = await startFakeDocker(t);
  return {
    docker,
    check: () =>
      new Promise<{ code: number; output: string }>((resolve) => {
        const child = execFile(process.execPath, ["scripts/check-docker.ts"], { env: { ...process.env, DOCKER_SOCKET: docker.socketPath } }, (_, stdout, stderr) =>
          resolve({ code: child.exitCode!, output: stdout + stderr }));
      }),
  };
}

test("si está todo, no dice nada", async (t) => {
  const { check } = await machine(t);
  assert.deepEqual(await check(), { code: 0, output: "" });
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
