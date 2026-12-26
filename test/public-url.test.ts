import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test, type TestContext } from "node:test";
import { DEMO_NEWCOMER, DEMO_OWNER, DEMO_PASSWORD } from "../src/lib/demo.ts";
import { submit } from "./browser.ts";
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
  const invited = await submit(`${proxy}/cuentas`, { accion: "invitar", para: "Ada" }, { headers: { cookie: panel.cookie(), origin: PUBLIC } });
  assert.match(invited.body, /value="https:\/\/panel\.example\.com\/invitacion\/[\w-]{43}"/);
  const { stdout } = spawnSync(process.execPath, ["scripts/admin-link.ts"], { env: { ...process.env, PANEL_ACCOUNTS: panel.accounts, PANEL_URL: PUBLIC }, encoding: "utf8" });
  assert.match(stdout, /^https:\/\/panel\.example\.com\/clave\/[\w-]{43}$/m);
});

test("con una dirección de afuera, los cambios solo se aceptan desde ella", async (t) => {
  const { panel, proxy } = await panelBehindProxy(t);
  const logIn = (url: string, headers: Record<string, string>) => submit(`${url}/login`, { name: DEMO_NEWCOMER, password: DEMO_PASSWORD }, { headers });
  assert.equal((await logIn(proxy, { origin: PUBLIC })).status, 303);
  const others = ["http://panel.example.com", "https://otro.example.com", "https://panel.example.com:444", "null", ""];
  for (const origin of others) assert.equal((await logIn(proxy, { origin })).status, 403, origin);
  // Escribir otro nombre en el pedido no lo hace pasar por el del panel.
  assert.equal((await logIn(proxy, { origin: "https://otro.example.com", host: "otro.example.com" })).status, 403);
  // Entrando directo dice por dónde hay que ir.
  const direct = await logIn(panel.url, {});
  assert.deepEqual([direct.status, direct.body], [403, "Abrí el panel desde https://panel.example.com."]);
});

test("con una dirección de afuera, las cookies viajan solo por HTTPS", async (t) => {
  const { proxy } = await panelBehindProxy(t);
  const { headers } = await submit(`${proxy}/login`, { name: DEMO_NEWCOMER, password: DEMO_PASSWORD }, { headers: { origin: PUBLIC } });
  const cookies = headers["set-cookie"] ?? [];
  assert.ok(cookies.length > 0 && cookies.every((cookie) => /; Secure/i.test(cookie)), cookies.join("\n"));
  // Con el código activado hay otra, entre la contraseña y el código.
  const owner = await submit(`${proxy}/login`, { name: DEMO_OWNER, password: DEMO_PASSWORD }, { headers: { origin: PUBLIC } });
  assert.match(owner.headers["set-cookie"]![0]!, /Path=\/login; .*Secure|Secure.*Path=\/login/i);
});

test("con una dirección de afuera mal escrita, el panel no arranca y dice por qué", async () => {
  for (const wrong of ["panel.example.com", "http://panel.example.com", "https://panel.example.com/panel", "https://ada@panel.example.com", "https://panel.example.com?a"]) {
    const panel = await runPanel({ PANEL_URL: wrong });
    assert.equal(panel.url, null, wrong);
    assert.match(panel.output(), /PANEL_URL tiene que ser la dirección/);
  }
});
