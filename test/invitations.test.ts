import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { send, submit } from "./browser.ts";
import { everythingIn, startPanel } from "./panel.ts";

async function panelWith(t: TestContext) {
  const panel = await startPanel();
  t.after(panel.close);
  const headers = { cookie: panel.cookie() };
  return {
    ...panel,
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
