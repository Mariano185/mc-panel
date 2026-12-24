import assert from "node:assert/strict";
import { networkInterfaces } from "node:os";
import { test, type TestContext } from "node:test";
import { runPanel } from "./panel.ts";

/** La IP con la que otro equipo vería a esta máquina. */
const lanAddress = Object.values(networkInterfaces()).flat().find((address) => address?.family === "IPv4" && !address.internal)?.address;

/** Levanta la demo y devuelve su puerto. */
async function startDemo(t: TestContext, ...args: string[]) {
  // HOST viene de afuera a propósito: la demo no le tiene que hacer caso.
  const demo = await runPanel({ HOST: "0.0.0.0" }, ["scripts/demo.ts", ...args]);
  t.after(demo.close);
  assert.ok(demo.url, demo.output());
  return new URL(demo.url).port;
}

const opens = (address: string) => fetch(`http://${address}/login`).then((response) => response.ok, () => false);

test("la demo no se puede abrir desde otro equipo, salvo con --lan", { skip: !lanAddress && "sin red" }, async (t) => {
  const localPort = await startDemo(t);
  assert.equal(await opens(`${lanAddress}:${localPort}`), false);
  const lanPort = await startDemo(t, "--lan");
  assert.equal(await opens(`${lanAddress}:${lanPort}`), true);
});

test("la demo no entrega archivos del proyecto", async (t) => {
  const port = await startDemo(t);
  for (const path of ["/src/middleware.ts", "/package.json", `/@fs${process.cwd()}/package.json`]) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: "manual" });
    assert.equal(response.status, 303, path);
  }
});
