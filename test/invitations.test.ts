import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { createInvitation } from "../src/lib/links.ts";
import { send, submit } from "./browser.ts";
import { everythingIn, startPanel, turnOnCode } from "./panel.ts";

const LU = { name: "Lunita22", password: "una clave bien larga" };
const DAY = 24 * 60 * 60 * 1000;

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

/** Lo que dice cada columna de la fila de una cuenta. */
const cells = (page: string, name: string) => {
  const row = new RegExp(`<tr[^>]*>(?:(?!</tr>)[^])*${name}<[^]*?</tr>`).exec(page)?.[0] ?? assert.fail(`No está ${name}`);
  return [...row.matchAll(/<td[^>]*>([^<]*)</g)].map(([, text]) => text!.trim());
};

test("Cuentas dice quién tiene activado el código", async (t) => {
  const { url, cookie, accountsPage } = await panelWith(t);
  assert.equal(cells(await accountsPage(), "MateAmargo")[0], "Sí, obligatorio");
  assert.equal(cells(await accountsPage(), DEMO_NEWCOMER)[0], "No");
  await turnOnCode(url, cookie(undefined, DEMO_NEWCOMER));
  assert.equal(cells(await accountsPage(), DEMO_NEWCOMER)[0], "Sí");
});

test("Cuentas dice cuándo usó el panel cada uno, aunque después haya salido", async (t) => {
  const { url, cookie, accountsPage } = await panelWith(t);
  const seen = async (name = DEMO_NEWCOMER) => cells(await accountsPage(), name)[1];
  assert.deepEqual([await seen("MateAmargo"), await seen()], ["Ahora", "Nunca"]);
  const headers = { cookie: cookie(Date.now() - 3 * 60 * 60 * 1000, DEMO_NEWCOMER) };
  assert.equal(await seen(), "Hace 3 h");
  // Salir borra la sesión, pero no cuándo la usó.
  await submit(`${url}/logout`, {}, { headers });
  assert.equal(await seen(), "Ahora");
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

test("con la invitación se crea la cuenta y se entra directo, sin ningún server", async (t) => {
  const { url, invitation } = await panelWith(t);
  const link = invitation();
  for (let i = 0; i < 3; i++) assert.match((await send(link)).body, /vence en 7 días/);
  const created = await submit(link, LU);
  assert.deepEqual([created.status, created.headers.location], [303, "/"]);
  const headers = { cookie: created.cookie! };
  assert.match((await send(url, { headers })).body, /Todavía no estás en ningún server/);
  assert.equal((await send(`${url}/servers/1`, { headers })).status, 404);

  const again = await submit(link, { ...LU, name: "Otra" });
  assert.deepEqual([again.status, again.cookie, /Este enlace ya se usó/.test(again.body)], [410, undefined, true]);
});

test("si dos usan la invitación a la vez, entra uno solo", async (t) => {
  const { invitation } = await panelWith(t);
  const link = invitation();
  const replies = await Promise.all(["Ana", "Beto", "Caro"].map((name) => submit(link, { ...LU, name })));
  assert.deepEqual(replies.map(({ status }) => status).sort(), [303, 410, 410]);
});

test("un nombre ocupado no gasta la invitación, y no distingue mayúsculas", async (t) => {
  const { invitation } = await panelWith(t);
  const link = invitation();
  const taken = await submit(link, { ...LU, name: "mateamargo" });
  assert.equal(taken.status, 400);
  assert.match(taken.body, /Ese nombre ya está usado/);
  assert.equal((await submit(link, LU)).status, 303);
});

test("la invitación vence a los 7 días", async (t) => {
  const { invitation, accountsPage } = await panelWith(t);
  const late = await submit(invitation(Date.now() - 7 * DAY), LU);
  assert.deepEqual([late.status, /Este enlace venció/.test(late.body)], [410, true]);
  assert.match(await accountsPage(), /No hay ninguna\./);
  for (const [left, words] of [[7 * DAY, "7 días"], [2.9 * DAY, "2 días"], [1.5 * DAY, "36 horas"]] as const) {
    assert.match((await send(invitation(Date.now() - 7 * DAY + left - 1000))).body, new RegExp(`vence en ${words}`));
  }
  const inTime = invitation(Date.now() - 7 * DAY + 60_000);
  assert.match(await accountsPage(), /Vence en 1 hora/);
  assert.equal((await submit(inTime, LU)).status, 303);
});
