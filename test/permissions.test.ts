import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type ActionName, actions } from "../agent/actions.ts";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { send } from "./browser.ts";
import { startPanel } from "./panel.ts";
import { openTab } from "./tab.ts";

/** El panel con el server a nombre de otro: así el admin es alguien más. */
async function panelWith(t: TestContext) {
  const server = new SimulatedServer({ seed: 1 });
  const panel = await startPanel({ server });
  const db = openAccounts(panel.accounts);
  t.after(() => (db.close(), panel.close()));
  db.prepare("UPDATE servers SET owner_id = (SELECT id FROM accounts WHERE name = ?)").run(DEMO_NEWCOMER);
  const as = (name?: string) => {
    const cookie = panel.cookie(undefined, name);
    return {
      open: (path = "") => send(`${panel.url}/servers/1${path}`, { headers: { cookie } }),
      /** Pide una acción como el navegador. */
      ask: async (action: ActionName, params: object = {}) => {
        const headers = { cookie, origin: panel.url, "content-type": "application/json" };
        const { status, body } = await send(`${panel.url}/api/servers/1/action`, { method: "POST", headers, body: JSON.stringify({ action, params }) });
        return { status, ...(JSON.parse(body) as { code?: string; error?: string; data?: any }) };
      },
      openTab: () => openTab(t, panel, cookie),
    };
  };
  return { ...panel, server, db, admin: as(), owner: as(DEMO_NEWCOMER) };
}

test("las acciones que cambian algo las puede pedir solo el dueño, y a los demás les llega que es solo para mirar", async (t) => {
  const { server, admin, owner } = await panelWith(t);
  for (const [action, { changes }] of Object.entries(actions)) {
    if (!changes) continue;
    const reply = await admin.ask(action as ActionName, { name: "ElZorro", command: "list" });
    assert.deepEqual([reply.status, reply.code], [403, "forbidden"], action);
  }
  assert.equal((await server.status()).playersOnline, 3);

  const notice = /Solo lectura: desde acá podés mirar/;
  const tab = await admin.openTab();
  assert.equal((await tab.next("snapshot")).snapshot.status.readOnly, true);
  assert.equal((await admin.ask("server.status")).data.readOnly, true);
  assert.match((await admin.open()).body, notice);

  assert.doesNotMatch((await owner.open()).body, notice);
  assert.equal((await owner.ask("server.stop")).status, 200);
  assert.equal((await tab.next("status")).status.readOnly, true);
});

/** Lo que se contesta de una pantalla que no existe. */
const NOT_HERE = /Acá no hay nada/;
/** Los enlaces del menú. */
const menu = (page: string) => [...page.matchAll(/<a href="\/servers\/1(?:\/(\w+))?"[^>]*class/g)].map(([, screen]) => screen ?? "");

test("el admin no lee la consola de un server que no es suyo: le llegan solo los globitos del chat", async (t) => {
  const { server, admin, owner } = await panelWith(t);
  await server.sendCommand("say secreto");
  server.chat("ElZorro", "hola a todos");
  const screen = await admin.open("/consola");
  assert.deepEqual([screen.status, NOT_HERE.test(screen.body)], [404, true]);
  assert.equal((await admin.ask("console.history")).code, "forbidden");
  const [tab, all] = [await admin.openTab(), await owner.openTab()];
  const texts = ({ snapshot }: any) => snapshot.console.map(({ text }: any) => text);
  assert.deepEqual(texts(await tab.next("snapshot")), ["hola a todos"], "del chat de antes, tampoco");
  assert.ok(texts(await all.next("snapshot")).includes("[Server] secreto"));
  await server.sendCommand("say otro secreto");
  server.chat("ElZorro", "chau");
  await tab.next("console", ({ line }) => line.text === "chau");
  assert.doesNotMatch(JSON.stringify(tab.events), /secreto/);

  assert.deepEqual(menu((await admin.open()).body), ["", "jugadores", "graficos"]);
  assert.deepEqual(menu((await owner.open()).body), ["", "consola", "jugadores", "graficos"]);
  assert.equal((await owner.open("/consola")).status, 200);
});
