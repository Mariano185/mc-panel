import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { send } from "./browser.ts";
import { kickEveryone, startPanel, wait } from "./panel.ts";

const SCREENS = ["", "/tramposos", "/bitacora", "/consola", "/jugadores", "/graficos"];

async function panelWith(t: TestContext, server = new SimulatedServer({ seed: 1 })) {
  const panel = await startPanel({ server });
  t.after(panel.close);
  return {
    ...panel,
    /** Lo que contestan las pantallas y los pedidos de un server. */
    visit: async (id: string, cookie: string) => {
      const headers = { cookie, origin: panel.url, "content-type": "application/json" };
      const body = JSON.stringify({ action: "server.status" });
      const replies = [
        ...(await Promise.all(SCREENS.map((screen) => send(`${panel.url}/servers/${id}${screen}`, { headers })))),
        await send(`${panel.url}/api/servers/${id}/action`, { method: "POST", headers, body }),
        await send(`${panel.url}/api/servers/${id}/events`, { method: "HEAD", headers }),
      ];
      return replies.map(({ status, body }) => ({ status, body }));
    },
  };
}

test("las direcciones dicen de qué server son, y uno que no existe contesta 404 en todas", async (t) => {
  const { visit, cookie } = await panelWith(t);
  assert.deepEqual((await visit("1", cookie())).map(({ status }) => status), [200, 200, 200, 200, 200, 200, 200, 405]);
  for (const id of ["2", "0", "01x", "1%20OR%201", "99999999999999999999"]) {
    const replies = await visit(id, cookie());
    assert.deepEqual(replies.map(({ status }) => status), Array(8).fill(404), id);
    assert.match(replies[0]!.body, /Acá no hay nada/);
  }
});

test("a quien no está en el server se le contesta lo mismo que si no existiera", async (t) => {
  const { visit, cookie } = await panelWith(t);
  const outsider = cookie(undefined, DEMO_NEWCOMER);
  const [real, missing] = [await visit("1", outsider), await visit("2", outsider)];
  assert.deepEqual(real.map(({ status }) => status), Array(8).fill(404));
  assert.deepEqual(real, missing);
});

test("Mis servers muestra cada uno con su estado, cuántos juegan y qué sos", async (t) => {
  const server = new SimulatedServer({ seed: 1 });
  const { url, cookie, stopAgent } = await panelWith(t, server);
  const list = async (name?: string) => (await send(url, { headers: { cookie: cookie(undefined, name) } })).body;
  const page = await list();
  assert.match(page, /<a href="\/servers\/1"[^]*El server de MateAmargo[^]*Prendido, 3 jugando[^]*Sos el dueño/);
  await kickEveryone(server);
  assert.match(await list(), /Prendido, sin nadie jugando/);
  await server.stop();
  assert.match(await list(), /Guardando el mundo…/);
  wait(server, 10);
  assert.match(await list(), /Apagado/);
  await stopAgent();
  assert.match(await list(), /No se sabe cómo está: el agente no responde\./);

  const empty = await list(DEMO_NEWCOMER);
  assert.match(empty, /Todavía no estás en ningún server\./);
  assert.doesNotMatch(empty, /MateAmargo|servers\/1/);
});
