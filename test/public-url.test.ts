import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test, type TestContext } from "node:test";
import { send, submit } from "./browser.ts";
import { runPanel, startPanel } from "./panel.ts";
import { startProxy } from "./proxy.ts";

const PUBLIC = "https://panel.example.com";

/** Un panel que se abre desde afuera por un proxy, que es el que pone el HTTPS. */
async function panelBehindProxy(t: TestContext) {
  const panel = await startPanel({ env: { PANEL_URL: PUBLIC } });
  t.after(panel.close);
  return { panel, proxy: await startProxy(t, panel.url) };
}

test("los enlaces se arman con la dirección de afuera", async (t) => {
  const { panel, proxy } = await panelBehindProxy(t);
  const invited = await submit(`${proxy}/cuentas`, { accion: "invitar", para: "Ada" }, { headers: { cookie: panel.cookie() } });
  assert.match(invited.body, /value="https:\/\/panel\.example\.com\/invitacion\/[\w-]{43}"/);
  const { stdout } = spawnSync(process.execPath, ["scripts/admin-link.ts"], { env: { ...process.env, PANEL_ACCOUNTS: panel.accounts, PANEL_URL: PUBLIC }, encoding: "utf8" });
  assert.match(stdout, /^https:\/\/panel\.example\.com\/clave\/[\w-]{43}$/m);
});

test("con una dirección de afuera mal escrita, el panel no arranca y dice por qué", async () => {
  for (const wrong of ["panel.example.com", "http://panel.example.com", "https://panel.example.com/panel", "https://ada@panel.example.com", "https://panel.example.com?a"]) {
    const panel = await runPanel({ PANEL_URL: wrong });
    assert.equal(panel.url, null, wrong);
    assert.match(panel.output(), /PANEL_URL tiene que ser la dirección/);
  }
});
