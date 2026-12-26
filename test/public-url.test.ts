import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { networkInterfaces } from "node:os";
import { test, type TestContext } from "node:test";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { DEMO_NEWCOMER, DEMO_OWNER, DEMO_PASSWORD } from "../src/lib/demo.ts";
import { MAX_FAILURES } from "../src/lib/login-attempts.ts";
import { type RequestOptions, send, submit } from "./browser.ts";
import { runPanel, startPanel } from "./panel.ts";
import { PROXY_IDLE_MS, startProxy } from "./proxy.ts";
import { openTab } from "./tab.ts";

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

test("con una dirección de afuera, las cookies viajan solo por HTTPS, y las de antes no valen", async (t) => {
  const { panel, proxy } = await panelBehindProxy(t);
  const headers = { origin: PUBLIC };
  const [cookie] = (await submit(`${proxy}/login`, { name: DEMO_NEWCOMER, password: DEMO_PASSWORD }, { headers })).headers["set-cookie"]!;
  assert.match(cookie!, /^__Host-mc-panel-session=/);
  assert.match(cookie!, /; Path=\/;.*; Secure/);
  const session = cookie!.split(";")[0]!;
  assert.equal((await send(proxy, { headers: { cookie: session } })).status, 200);
  assert.equal((await send(proxy, { headers: { cookie: session.replace("__Host-", "") } })).status, 303);
  // Sin Secure, el navegador no la borra.
  const [deleted] = (await submit(`${proxy}/logout`, {}, { headers: { ...headers, cookie: session } })).headers["set-cookie"]!;
  assert.match(deleted!, /^__Host-mc-panel-session=deleted;.*Secure/);
  // Con el código activado hay otra, entre la contraseña y el código.
  const [pending] = (await submit(`${proxy}/login`, { name: DEMO_OWNER, password: DEMO_PASSWORD }, { headers })).headers["set-cookie"]!;
  assert.match(pending!, /^__Secure-mc-panel-code=.*; Path=\/login;.*; Secure/);
  assert.equal((await send(`${panel.url}/login/codigo`, { headers: { cookie: pending!.split(";")[0]! } })).status, 200);
});

/** Falla un intento de entrar, y devuelve qué contestó. Cada uno usa otro nombre, para que no lo frene el límite de la cuenta. */
let attempts = 0;
const fail = async (url: string, options: RequestOptions = {}) =>
  (await submit(`${url}/login`, { name: `Nadie_${++attempts}`, password: "mal" }, { ...options, headers: { origin: PUBLIC, ...options.headers } })).status;

test("cada visitante que llega por el proxy tiene su límite de intentos, y no puede inventarse otra dirección", async (t) => {
  const { proxy } = await panelBehindProxy(t);
  for (let i = 0; i < MAX_FAILURES; i++) assert.equal(await fail(proxy, { from: "127.0.0.2", headers: { "x-forwarded-for": `203.0.113.${i}` } }), 401);
  for (const forged of ["203.0.113.99", "127.0.0.3", "", "203.0.113.98, 203.0.113.97"]) {
    assert.equal(await fail(proxy, { from: "127.0.0.2", headers: { "x-forwarded-for": forged } }), 429, forged);
  }
  for (const [name, value] of [["forwarded", "for=203.0.113.99"], ["x-real-ip", "203.0.113.99"], ["x-client-ip", "203.0.113.99"]] as const) {
    assert.equal(await fail(proxy, { from: "127.0.0.2", headers: { [name]: value } }), 429, name);
  }
  assert.equal(await fail(proxy, { from: "127.0.0.3" }), 401, "otro visitante");
});

test("en IPv6 el límite es de toda la red de quien prueba, que tiene direcciones de sobra", async (t) => {
  const { panel } = await panelBehindProxy(t);
  // Le habla al panel como el proxy.
  const from = (ip: string) => fail(panel.url, { headers: { "x-forwarded-for": ip } });
  const same = ["2001:db8:1:2::1", "2001:db8:1:2:ffff::9", "2001:0DB8:0001:0002:0:0:0:3", "2001:db8:1:2:a:b:c:d", "2001:db8:1:2::"];
  for (const ip of same) assert.equal(await from(ip), 401, ip);
  assert.equal(await from("2001:db8:1:2::ffff"), 429);
  assert.equal(await from("2001:db8:1:3::1"), 401, "otra red");
  // Una de IPv4 escrita como IPv6 es una sola.
  for (let i = 0; i < MAX_FAILURES; i++) assert.equal(await from("::ffff:203.0.113.5"), 401);
  assert.equal(await from("203.0.113.5"), 429);
  assert.equal(await from("::ffff:203.0.113.6"), 401);
});

/** Una dirección de esta máquina en la red. En CI siempre hay. */
const onTheNetwork = Object.values(networkInterfaces()).flat().find((address) => address?.family === "IPv4" && !address.internal)?.address;
const skip = !onTheNetwork && "esta máquina no tiene red";

test("a quien llega directo desde otra máquina no se le cree la dirección que dice", { skip }, async (t) => {
  const panel = await startPanel({ env: { PANEL_URL: PUBLIC, HOST: "0.0.0.0" } });
  t.after(panel.close);
  // El panel no sabe que esa dirección es de su propia máquina: hace de otra.
  const direct = `http://${onTheNetwork}:${new URL(panel.url).port}`;
  for (let i = 0; i < MAX_FAILURES; i++) assert.equal(await fail(direct, { headers: { "x-forwarded-for": `203.0.113.${i}` } }), 401);
  assert.equal(await fail(direct, { headers: { "x-forwarded-for": "203.0.113.99" } }), 429);
});

test("el proxy puede hablarle al panel por la dirección de la red", { skip }, async (t) => {
  const panel = await startPanel({ env: { PANEL_URL: PUBLIC, HOST: onTheNetwork! } });
  t.after(panel.close);
  const proxy = await startProxy(t, panel.url);
  for (let i = 0; i < MAX_FAILURES; i++) assert.equal(await fail(proxy, { from: "127.0.0.2" }), 401);
  assert.equal(await fail(proxy, { from: "127.0.0.2" }), 429);
  assert.equal(await fail(proxy, { from: "127.0.0.3" }), 401);
});

test("los datos en vivo pasan por el proxy en el momento, y no se cortan aunque no pase nada", async (t) => {
  const server = new SimulatedServer({ seed: 1 });
  const panel = await startPanel({ server, env: { PANEL_URL: PUBLIC } });
  t.after(panel.close);
  const tab = await openTab(t, { url: await startProxy(t, panel.url), cookie: panel.cookie });
  await tab.next("snapshot");
  assert.equal(tab.buffering, "no");
  await server.sendCommand("say hola");
  await tab.next("console", ({ line }) => line.text === "[Server] hola");
  await new Promise((resolve) => setTimeout(resolve, PROXY_IDLE_MS + 2000));
  assert.equal(tab.ended, false);
  await server.sendCommand("say sigo acá");
  await tab.next("console", ({ line }) => line.text === "[Server] sigo acá");
});

test("con una dirección de afuera mal escrita, el panel no arranca y dice por qué", async () => {
  for (const wrong of ["panel.example.com", "http://panel.example.com", "https://panel.example.com/panel", "https://ada@panel.example.com", "https://panel.example.com?a"]) {
    const panel = await runPanel({ PANEL_URL: wrong });
    assert.equal(panel.url, null, wrong);
    assert.match(panel.output(), /PANEL_URL tiene que ser la dirección/);
  }
});
