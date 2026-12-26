import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test, type TestContext } from "node:test";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { createAdminLink } from "../src/lib/links.ts";
import { send, submit } from "./browser.ts";
import { everythingIn, startPanel, turnOnCode } from "./panel.ts";

const ADA = { name: "Ada_1", password: "una clave bien larga" };

async function panelWith(t: TestContext) {
  const panel = await startPanel({ noAccounts: true });
  t.after(panel.close);
  /** El enlace que da el comando de la máquina, con la dirección del panel. */
  const adminLink = () => {
    const { HOST, PORT } = { HOST: "127.0.0.1", PORT: new URL(panel.url).port };
    const { stdout, stderr } = spawnSync(process.execPath, ["scripts/admin-link.ts"], { env: { ...process.env, PANEL_ACCOUNTS: panel.accounts, HOST, PORT }, encoding: "utf8" });
    return /^http\S+$/m.exec(stdout)?.[0] ?? assert.fail(stderr);
  };
  return { ...panel, adminLink };
}

test("con el enlace del admin se crea su cuenta, una sola vez", async (t) => {
  const { adminLink, accounts } = await panelWith(t);
  const link = adminLink();
  for (let i = 0; i < 3; i++) assert.match((await send(link)).body, /Creá la cuenta de admin/);

  const created = await submit(link, ADA);
  assert.deepEqual([created.status, created.headers.location], [303, "/"]);
  const again = await submit(link, { ...ADA, name: "Otra" });
  assert.equal(again.status, 410);
  for (const { body } of [again, await send(link)]) {
    assert.match(body, /Este enlace ya se usó/);
    assert.doesNotMatch(body, /<form/);
  }

  const saved = everythingIn(accounts);
  assert.match(saved, /Ada_1/);
  assert.ok(!saved.includes(ADA.password) && !saved.includes(link.split("/").at(-1)!));
});

test("hasta activar el código, el admin no puede usar nada más que Mi cuenta", async (t) => {
  const { url, adminLink } = await panelWith(t);
  const headers = { cookie: (await submit(adminLink(), ADA)).cookie! };
  for (const path of ["/", "/cuentas", "/servers/1", "/no-existe"]) {
    const reply = await send(url + path, { headers });
    assert.deepEqual([reply.status, reply.headers.location], [303, "/cuenta"], path);
  }
  for (const options of [{ method: "HEAD" }, { method: "GET" }]) assert.equal((await send(`${url}/api/servers/1/events`, { headers, ...options })).status, 403);
  assert.equal((await submit(`${url}/cuentas`, { accion: "invitar", para: "Colado" }, { headers })).status, 303);

  await turnOnCode(url, headers.cookie, ADA.password);
  for (const path of ["/", "/cuentas", "/servers/1"]) assert.equal((await send(url + path, { headers })).status, 200, path);
  assert.match((await send(`${url}/cuentas`, { headers })).body, /No hay ninguna\./);
});

test("si ya hay un admin, el enlace le cambia la contraseña y cierra sus sesiones, una sola vez", async (t) => {
  const { url, adminLink, accounts } = await panelWith(t);
  const enter = (password: string) => submit(`${url}/login`, { name: ADA.name, password });
  const { cookie } = await submit(adminLink(), ADA);
  await turnOnCode(url, cookie!, ADA.password);
  // Con el código activado, la contraseña sola lleva a la pantalla que lo pide.
  assert.equal((await enter(ADA.password)).headers.location, "/login/codigo");

  const [old, link] = [adminLink(), adminLink()];
  assert.match((await submit(old, { password: "otra clave bien larga" })).body, /Este enlace se anuló/);
  for (let i = 0; i < 3; i++) assert.match((await send(link)).body, /Contraseña nueva para Ada_1/);
  const short = await submit(link, { password: "corta" });
  assert.deepEqual([short.status, /Faltan 7 letras/.test(short.body)], [400, true]);
  assert.equal((await send(`${url}/servers/1`, { headers: { cookie: cookie! } })).status, 200);

  const changed = await submit(link, { password: "otra clave bien larga" });
  assert.deepEqual([changed.status, changed.headers.location], [303, "/login"]);
  assert.equal((await send(`${url}/servers/1`, { headers: { cookie: cookie! } })).status, 303);
  assert.equal((await enter(ADA.password)).status, 401);
  // El enlace apagó el código: entra sin él, y lo tiene que activar de nuevo.
  const entered = await enter("otra clave bien larga");
  assert.equal(entered.headers.location, "/");
  assert.equal((await send(url, { headers: { cookie: entered.cookie! } })).headers.location, "/cuenta");

  const again = await submit(link, { password: "y otra clave más larga" });
  assert.deepEqual([again.status, /Este enlace ya se usó/.test(again.body)], [410, true]);
  assert.ok(!everythingIn(accounts).includes(link.split("/").at(-1)!));
});

test("quien está entrando con la contraseña vieja mientras se la cambia no se queda con una sesión", async (t) => {
  const { url, adminLink } = await panelWith(t);
  await submit(adminLink(), ADA);
  const passwords = [ADA.password, "la clave número uno", "la clave número dos", "la clave número tres"];
  for (const [i, next] of passwords.slice(1).entries()) {
    const change = submit(adminLink(), { password: next });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const { cookie } = await submit(`${url}/login`, { name: ADA.name, password: passwords[i]! });
    assert.equal((await change).status, 303);
    if (cookie) assert.equal((await send(`${url}/servers/1`, { headers: { cookie } })).status, 303);
  }
});

test("cada enlace sirve solo para lo suyo", async (t) => {
  const { adminLink } = await panelWith(t);
  const create = adminLink();
  assert.equal((await submit(create.replace("invitacion", "clave"), ADA)).status, 404);
  await submit(create, ADA);
  assert.equal((await submit(adminLink().replace("clave", "invitacion"), { ...ADA, name: "Otra" })).status, 404);
});

test("si dos usan el enlace a la vez, entra uno solo", async (t) => {
  const { adminLink } = await panelWith(t);
  const link = adminLink();
  const replies = await Promise.all(["Ada_1", "Beto", "Caro"].map((name) => submit(link, { ...ADA, name })));
  assert.deepEqual(replies.map(({ status }) => status).sort(), [303, 410, 410]);
});

test("un nombre o una contraseña que no sirven lo explican, y no gastan el enlace", async (t) => {
  const { adminLink } = await panelWith(t);
  const link = adminLink();
  for (const [fields, reason] of [
    [{ name: "yo" }, /De 3 a 16 letras/], [{ name: "José" }, /De 3 a 16 letras/], [{ name: "a".repeat(17) }, /De 3 a 16 letras/], [{ name: "<b>ada" }, /De 3 a 16 letras/],
    [{ password: "once letras" }, /Falta 1 letra para llegar a 12/], [{ password: "" }, /Faltan 12 letras/],
  ] as const) {
    const reply = await submit(link, { ...ADA, ...fields });
    assert.equal(reply.status, 400, JSON.stringify(fields));
    assert.match(reply.body, reason);
  }
  assert.equal((await submit(link, ADA)).status, 303);
});

test("un enlace inventado o anulado por otro más nuevo no sirve", async (t) => {
  const { url, adminLink } = await panelWith(t);
  const old = adminLink();
  const current = adminLink();
  assert.match((await submit(old, ADA)).body, /Este enlace se anuló/);
  for (const made of [`${url}/invitacion/no-existe`, `${old}a`]) assert.equal((await submit(made, ADA)).status, 404);
  assert.equal((await submit(current, ADA)).status, 303);
});

test("el enlace del admin vence a las 24 horas", async (t) => {
  const { url, accounts } = await panelWith(t);
  const db = openAccounts(accounts);
  t.after(() => db.close());
  const HOUR = 3_600_000;
  const late = createAdminLink(db, Date.now() - 24 * HOUR);
  assert.match((await submit(url + late, ADA)).body, /Este enlace venció/);
  const inTime = createAdminLink(db, Date.now() - 24 * HOUR + 60_000);
  assert.equal((await submit(url + inTime, ADA)).status, 303);
});
