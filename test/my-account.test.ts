import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { createPasswordLink } from "../src/lib/links.ts";
import { type RequestOptions, send, submit } from "./browser.ts";
import { startPanel } from "./panel.ts";

const HOUR = 60 * 60 * 1000;
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

async function panelWith(t: TestContext) {
  const panel = await startPanel();
  t.after(panel.close);
  return {
    ...panel,
    /** Entra por el login, desde un navegador, y devuelve su cookie. */
    logIn: async (userAgent: string, { name = DEMO_NEWCOMER, password = "demo" } = {}) =>
      (await submit(`${panel.url}/login`, { name, password }, { headers: { "user-agent": userAgent } })).cookie!,
    myAccount: async (cookie: string) => (await send(`${panel.url}/cuenta`, { headers: { cookie } })).body,
    /** Aprieta un botón de Mi cuenta. */
    press: (cookie: string, fields: Record<string, string>, options: RequestOptions = {}) => submit(`${panel.url}/cuenta`, fields, { headers: { cookie }, ...options }),
  };
}

test("Mi cuenta dice quién sos y dónde está abierta la cuenta", async (t) => {
  const { cookie, logIn, myAccount } = await panelWith(t);
  cookie(Date.now() - 3 * HOUR, DEMO_NEWCOMER);
  cookie();
  const page = await myAccount(await logIn(CHROME));
  assert.match(page, /Entraste como TintaRoja\./);
  assert.match(page, /Chrome en Windows<[^]*Es esta<[^]*Un navegador<[^]*Hace 3 h</);
  // La del dueño no aparece.
  assert.equal(page.match(/Un navegador</g)!.length, 1);
});

/** El número con el que la pantalla cierra la sesión de ese navegador. */
const sessionId = (page: string, browser: string) => new RegExp(`${browser}<[^]*?name="id" value="(\\d+)"`).exec(page)?.[1] ?? assert.fail(`No está ${browser}`);

test("cerrar otra sesión la deja afuera, y la de ahora sigue", async (t) => {
  const { cookie, logIn, myAccount, press, url } = await panelWith(t);
  const [here, other] = [await logIn(CHROME), cookie(undefined, DEMO_NEWCOMER)];
  const page = await myAccount(here);
  assert.doesNotMatch(/Chrome en Windows<[^]*?<\/li>/.exec(page)![0], /button/);
  assert.equal((await press(here, { accion: "cerrar", id: sessionId(page, "Un navegador") })).status, 303);
  assert.doesNotMatch(await myAccount(here), /Un navegador/);
  assert.equal((await send(url, { headers: { cookie: other } })).headers.location, "/login");
});

test("nadie puede cerrar las sesiones de otra cuenta", async (t) => {
  const { cookie, logIn, myAccount, press, url } = await panelWith(t);
  const owner = cookie();
  const ownerPage = await myAccount(owner);
  cookie();
  const id = sessionId(await myAccount(owner), "Un navegador");
  assert.doesNotMatch(ownerPage, /TintaRoja/);
  const before = (await myAccount(owner)).match(/Un navegador/g)!.length;
  await press(await logIn(CHROME), { accion: "cerrar", id });
  assert.equal((await myAccount(owner)).match(/Un navegador/g)!.length, before);
  assert.equal((await send(url, { headers: { cookie: owner } })).status, 200);
});

const NEXT = "una clave bien larga";

test("cambiar la contraseña cierra las demás sesiones y conserva la de ahora", async (t) => {
  const { logIn, press, url } = await panelWith(t);
  const [here, other] = [await logIn(CHROME), await logIn(CHROME)];
  const changed = await press(here, { accion: "contraseña", current: "demo", password: NEXT });
  assert.equal(changed.status, 303);
  const page = await send(url + changed.headers.location, { headers: { cookie: here } });
  assert.match(page.body, /Listo, la contraseña cambió/);
  assert.equal((await send(url, { headers: { cookie: other } })).status, 303);
  assert.equal(await logIn(CHROME), undefined);
  assert.ok(await logIn(CHROME, { password: NEXT }));
});

test("si mientras se la cambia otro la cambia y cierra la sesión, vale la del otro", async (t) => {
  const { accounts, logIn, press, url } = await panelWith(t);
  const db = openAccounts(accounts);
  t.after(() => db.close());
  const cookie = await logIn(CHROME);
  const { id } = db.prepare("SELECT id FROM accounts WHERE name = ?").get(DEMO_NEWCOMER) as { id: number };
  const intruder = press(cookie, { accion: "contraseña", current: "demo", password: "la clave del intruso" });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal((await submit(url + createPasswordLink(db, id), { password: NEXT })).status, 303);
  await intruder;
  assert.equal(await logIn(CHROME, { password: "la clave del intruso" }), undefined);
  assert.ok(await logIn(CHROME, { password: NEXT }));
});

test("no se cambia sin la contraseña de ahora, ni por una corta", async (t) => {
  const { logIn, press } = await panelWith(t);
  const cookie = await logIn(CHROME);
  const wrong = await press(cookie, { accion: "contraseña", current: "otra", password: NEXT });
  assert.deepEqual([wrong.status, /La contraseña de ahora no es esa/.test(wrong.body)], [400, true]);
  // Una nueva que no sirve no es un intento: si contara, a la sexta quedaría bloqueado.
  for (let i = 0; i < 6; i++) {
    const short = await press(cookie, { accion: "contraseña", current: "demo", password: "corta" });
    assert.deepEqual([short.status, /Faltan 7 letras/.test(short.body)], [400, true]);
  }
  assert.ok(await logIn(CHROME));
});

test("equivocarse con la contraseña de ahora cuenta para los mismos límites que el login", async (t) => {
  const { logIn, press, myAccount } = await panelWith(t);
  const cookie = await logIn(CHROME);
  const attempt = (from: string, current = "otra") => press(cookie, { accion: "contraseña", current, password: NEXT }, { from });
  for (let i = 0; i < 5; i++) assert.equal((await attempt("127.0.0.5")).status, 400);
  const blocked = await attempt("127.0.0.5", "demo");
  assert.deepEqual([blocked.status, /Probá de nuevo en 15 minutos/.test(blocked.body)], [429, true]);
  assert.ok(Number(blocked.headers["retry-after"]) > 890);

  // También para el de la cuenta: con 15 más desde otras direcciones, se bloquea. El de quien prueba desde afuera es aparte.
  for (let i = 1; i <= 15; i += 5) {
    const replies = await Promise.all([0, 1, 2, 3, 4].map((j) => attempt(`127.0.4.${i + j}`)));
    assert.deepEqual(replies.map(({ status }) => status), [400, 400, 400, 400, 400]);
  }
  assert.equal((await attempt("127.0.4.99", "demo")).status, 429);
  assert.ok(await logIn(CHROME));
  assert.match(await myAccount(cookie), /Entraste como TintaRoja/);
});
