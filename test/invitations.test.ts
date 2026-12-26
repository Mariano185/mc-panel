import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { createInvitation } from "../src/lib/links.ts";
import { send, submit } from "./browser.ts";
import { everythingIn, startPanel } from "./panel.ts";

const LU = { name: "Lunita22", password: "una clave bien larga" };

async function panelWith(t: TestContext) {
  const panel = await startPanel();
  const db = openAccounts(panel.accounts);
  t.after(() => (db.close(), panel.close()));
  const headers = { cookie: panel.cookie() };
  return {
    ...panel,
    /** Una invitación creada en ese momento, sin pasar por la pantalla. */
    invitation: (now?: number) => panel.url + createInvitation(db, "alguien", now),
    accountsPage: async () => (await send(`${panel.url}/cuentas`, { headers })).body,
    /** Aprieta un botón de Cuentas. */
    press: (fields: Record<string, string>) => submit(`${panel.url}/cuentas`, fields, { headers }),
  };
}

test("el admin invita a alguien y el enlace se muestra una única vez", async (t) => {
  const { url, press, accountsPage, accounts } = await panelWith(t);
  const made = await press({ accion: "invitar", para: " la prima de Lu " });
  assert.match(made.body, /Mandale este enlace a la prima de Lu</);
  const link = new RegExp(`${url}/invitacion/[\\w-]{43}`).exec(made.body)?.[0] ?? assert.fail(made.body);
  assert.match((await send(link)).body, /Te invitaron al panel/);

  const page = await accountsPage();
  assert.match(page, /Para la prima de Lu<[^]*Vence en 7 días/);
  const secret = link.split("/").at(-1)!;
  assert.ok(!page.includes(secret) && !everythingIn(accounts).includes(secret));
  assert.match((await press({ accion: "invitar", para: "" })).body, /Mandale este enlace a alguien</);
});

/** Anula las invitaciones apretando el botón que muestra la pantalla. */
const cancelFields = (page: string, who: string) => {
  const id = new RegExp(`Para ${who}</[^]*?name="id" value="(\\d+)"`).exec(page)?.[1] ?? assert.fail(`No está la de ${who}`);
  return { accion: "anular", id };
};

test("una invitación anulada desaparece de la lista y no deja crear la cuenta", async (t) => {
  const { url, press, accountsPage } = await panelWith(t);
  const link = new RegExp(`${url}/invitacion/[\\w-]+`).exec((await press({ accion: "invitar", para: "Tincho" })).body)![0];
  await press({ accion: "invitar", para: "Otro" });
  const page = (await press(cancelFields(await accountsPage(), "Tincho"))).body;
  assert.doesNotMatch(page, /Tincho/);
  assert.match(page, /Para Otro/);
  const reply = await submit(link, LU);
  assert.equal(reply.status, 410);
  assert.match(reply.body, /Este enlace se anuló/);
});

test("Cuentas muestra quiénes tienen cuenta", async (t) => {
  const { accountsPage, invitation } = await panelWith(t);
  await submit(invitation(), LU);
  assert.match(await accountsPage(), /MateAmargo[^]*admin[^]*TintaRoja[^]*Lunita22/);
});

test("quien no es admin no puede ver ni usar Cuentas", async (t) => {
  const { url, cookie, accountsPage } = await panelWith(t);
  const headers = { cookie: cookie(undefined, DEMO_NEWCOMER) };
  const missing = await send(`${url}/no-existe`, { headers });
  for (const reply of [await send(`${url}/cuentas`, { headers }), await submit(`${url}/cuentas`, { accion: "invitar", para: "Colado" }, { headers })]) {
    assert.deepEqual([reply.status, reply.body], [404, missing.body]);
  }
  assert.doesNotMatch((await send(url, { headers })).body, /cuentas/);
  assert.match(await accountsPage(), /No hay ninguna\./);
});
