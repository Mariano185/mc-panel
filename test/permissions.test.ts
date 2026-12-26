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
