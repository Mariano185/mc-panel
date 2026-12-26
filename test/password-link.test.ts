import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { DEMO_NEWCOMER, DEMO_OWNER, DEMO_PASSWORD } from "../src/lib/demo.ts";
import { createPasswordLink } from "../src/lib/links.ts";
import { send, submit } from "./browser.ts";
import { everythingIn, startPanel, turnOnCode } from "./panel.ts";

const NEXT = "otra clave bien larga";
const DAY = 24 * 60 * 60 * 1000;

async function panelWith(t: TestContext) {
  const panel = await startPanel();
  t.after(panel.close);
  const headers = { cookie: panel.cookie() };
  const press = (fields: Record<string, string>) => submit(`${panel.url}/cuentas`, fields, { headers });
  const accountsPage = async () => (await send(`${panel.url}/cuentas`, { headers })).body;
  /** El número con el que el botón de esa cuenta la nombra. */
  const idOf = async (name: string) => new RegExp(`${name}</[^]*?name="id" value="(\\d+)"`).exec(await accountsPage())?.[1] ?? assert.fail(`No hay botón para ${name}`);
  return {
    ...panel,
    press,
    accountsPage,
    /** Aprieta "Crear enlace" y devuelve el que muestra la pantalla. */
    newLink: async () => {
      const { body } = await press({ accion: "enlace", id: await idOf(DEMO_NEWCOMER) });
      return new RegExp(`${panel.url}/clave/[\\w-]{43}`).exec(body)?.[0] ?? assert.fail(body);
    },
    enter: (password: string) => submit(`${panel.url}/login`, { name: DEMO_NEWCOMER, password }),
  };
}

test("el admin crea un enlace para una cuenta, y abrirlo no cambia nada", async (t) => {
  const { newLink, enter, accountsPage, accounts } = await panelWith(t);
  const link = await newLink();
  for (let i = 0; i < 3; i++) assert.match((await send(link)).body, /Contraseña nueva para TintaRoja/);
  assert.equal((await enter(DEMO_PASSWORD)).headers.location, "/");
  const secret = link.split("/").at(-1)!;
  assert.ok(!(await accountsPage()).includes(secret) && !everythingIn(accounts).includes(secret));
});

test("al usarlo se cierran todas las sesiones de esa cuenta y se apaga su código", async (t) => {
  const { url, cookie, newLink, enter } = await panelWith(t);
  const hers = cookie(undefined, DEMO_NEWCOMER);
  await turnOnCode(url, hers);
  const link = await newLink();
  const open = [hers, cookie(undefined, DEMO_NEWCOMER)];
  assert.deepEqual([(await submit(link, { password: NEXT })).headers.location], ["/login"]);
  for (const cookie of open) assert.equal((await send(url, { headers: { cookie } })).headers.location, "/login");
  assert.equal((await enter(DEMO_PASSWORD)).status, 401);
  assert.equal((await enter(NEXT)).headers.location, "/");
  assert.equal((await send(url, { headers: { cookie: cookie() } })).status, 200, "la del admin sigue abierta");
});

test("quien ya se bloqueó probando entra apenas cambia la contraseña", async (t) => {
  const { newLink, enter } = await panelWith(t);
  for (let i = 0; i < 5; i++) await enter("no me acuerdo");
  assert.equal((await enter(DEMO_PASSWORD)).status, 429);
  await submit(await newLink(), { password: NEXT });
  assert.equal((await enter(NEXT)).headers.location, "/");
});

test("un enlace usado, vencido o anulado lo explica y no cambia la contraseña", async (t) => {
  const { newLink, enter, accounts } = await panelWith(t);
  const [cancelled, used] = [await newLink(), await newLink()];
  await submit(used, { password: NEXT });
  const db = openAccounts(accounts);
  const { id } = db.prepare("SELECT id FROM accounts WHERE name = ?").get(DEMO_NEWCOMER) as { id: number };
  const { origin } = new URL(used);
  const expired = origin + createPasswordLink(db, id, Date.now() - DAY);
  for (const [link, reason] of [[cancelled, /Este enlace se anuló/], [used, /Este enlace ya se usó/], [expired, /Este enlace venció/]] as const) {
    for (const reply of [await send(link), await submit(link, { password: "una tercera clave larga" })]) {
      assert.equal(reply.status, 410);
      assert.match(reply.body, reason);
    }
  }
  const inTime = origin + createPasswordLink(db, id, Date.now() - DAY + 60_000);
  db.close();
  assert.equal((await send(inTime)).status, 200);
  assert.equal((await enter(NEXT)).status, 303);
});

test("si cambia la contraseña por su cuenta, el enlace que tenía pendiente ya no sirve", async (t) => {
  const { url, cookie, newLink, enter } = await panelWith(t);
  const link = await newLink();
  const headers = { cookie: cookie(undefined, DEMO_NEWCOMER) };
  assert.equal((await submit(`${url}/cuenta`, { accion: "contraseña", current: DEMO_PASSWORD, password: NEXT }, { headers })).status, 303);
  assert.match((await submit(link, { password: "una tercera bien larga" })).body, /Este enlace se anuló/);
  assert.equal((await enter(NEXT)).status, 303);
});

test("el login dice a quién pedírselo", async (t) => {
  const { url, cookie } = await panelWith(t);
  assert.match((await send(`${url}/login`)).body, /¿Te olvidaste la contraseña\? Pedile al admin un enlace para cambiarla\./);
  for (const [name, reason] of [[DEMO_OWNER, /Corré <code>mc-panel admin/], [DEMO_NEWCOMER, /Pedile al admin un enlace/]] as const) {
    if (name === DEMO_NEWCOMER) await turnOnCode(url, cookie(undefined, name));
    const { cookie: pending } = await submit(`${url}/login`, { name, password: DEMO_PASSWORD });
    assert.match((await send(`${url}/login/codigo`, { headers: { cookie: pending! } })).body, reason);
  }
});

test("el admin no se puede crear uno a sí mismo, ni a una cuenta que no existe", async (t) => {
  const { accountsPage, press } = await panelWith(t);
  assert.doesNotMatch(await accountsPage(), /para que MateAmargo cambie/);
  for (const id of ["1", "99", "", "1.0"]) {
    const reply = await press({ accion: "enlace", id });
    assert.deepEqual([reply.status, reply.body.includes("/clave/")], [400, false], id);
  }
});
