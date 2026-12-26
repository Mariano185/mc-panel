import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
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
