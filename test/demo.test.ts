import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { test, type TestContext } from "node:test";

/** La IP con la que otro equipo vería a esta máquina. */
const lanAddress = Object.values(networkInterfaces()).flat().find((address) => address?.family === "IPv4" && !address.internal)?.address;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function startDemo(t: TestContext, ...args: string[]) {
  const port = await freePort();
  // HOST viene de afuera a propósito: la demo no le tiene que hacer caso.
  const demo = spawn(process.execPath, ["scripts/demo.ts", ...args], { env: { ...process.env, PORT: String(port), HOST: "0.0.0.0" }, stdio: "ignore" });
  const exited = new Promise((resolve) => demo.once("exit", resolve));
  t.after(async () => {
    demo.kill("SIGTERM");
    await exited;
  });
  for (let i = 0; i < 100; i++) {
    if (await opens(`127.0.0.1:${port}`)) return port;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("La demo no arrancó");
}

const opens = (address: string) => fetch(`http://${address}/login`).then((response) => response.ok, () => false);

test("la demo no se puede abrir desde otro equipo, salvo con --lan", { skip: !lanAddress && "sin red" }, async (t) => {
  const closed = await startDemo(t);
  assert.equal(await opens(`${lanAddress}:${closed}`), false);
  const open = await startDemo(t, "--lan");
  assert.equal(await opens(`${lanAddress}:${open}`), true);
});

test("la demo no entrega archivos del proyecto", async (t) => {
  const port = await startDemo(t);
  for (const path of ["/src/middleware.ts", "/package.json", `/@fs${process.cwd()}/package.json`]) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: "manual" });
    assert.equal(response.status, 303, path);
  }
});
