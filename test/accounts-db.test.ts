import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { DEMO_PASSWORD_HASH } from "../src/lib/password.ts";
import { runPanel } from "./panel.ts";

function folder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const start = (path: string) => runPanel({ PANEL_ACCOUNTS: path, PANEL_PASSWORD_HASH: DEMO_PASSWORD_HASH });

test("si la base de cuentas no se puede abrir, el panel no arranca y dice por qué", async (t) => {
  const dir = folder(t);
  writeFileSync(join(dir, "rota.sqlite"), "esto no es una base ".repeat(100));
  mkdirSync(join(dir, "carpeta.sqlite"));
  for (const [name, reason] of [["rota.sqlite", /not a database/], ["carpeta.sqlite", /EISDIR/]] as const) {
    const panel = await start(join(dir, name));
    await panel.close();
    assert.equal(panel.url, null, name);
    assert.equal(await panel.exited, 1, name);
    assert.match(panel.output(), /No se puede usar la base de cuentas/, name);
    assert.match(panel.output(), reason, name);
  }
});

test("la base de cuentas la puede leer solo el panel, y sigue ahí al volver a arrancar", async (t) => {
  const path = join(folder(t), "nueva", "cuentas.sqlite");
  for (let i = 0; i < 2; i++) {
    const panel = await start(path);
    await panel.close();
    assert.ok(panel.url, panel.output());
    assert.equal(statSync(path).mode & 0o777, 0o600);
  }
});
