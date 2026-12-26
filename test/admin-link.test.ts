import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { createAdminLink } from "../src/lib/links.ts";
import { send, submit } from "./browser.ts";
import { startPanel } from "./panel.ts";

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

/** Todo lo que hay guardado en la base de cuentas. */
function everythingIn(path: string): string {
  const db = new DatabaseSync(path, { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
  const rows = tables.map(({ name }) => db.prepare(`SELECT * FROM ${name}`).all());
  db.close();
  return JSON.stringify(rows);
}

test("con el enlace del admin se crea su cuenta, una sola vez", async (t) => {
  const { adminLink, accounts } = await panelWith(t);
  const link = adminLink();
  for (let i = 0; i < 3; i++) assert.match((await send(link)).body, /Creá la cuenta de admin/);

  const created = await submit(link, ADA);
  assert.deepEqual([created.status, created.headers.location], [303, "/login"]);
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
