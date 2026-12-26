import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import jsQR from "jsqr";
import { DEMO_KEY, DEMO_NEWCOMER, DEMO_OWNER, DEMO_PASSWORD } from "../src/lib/demo.ts";
import { PENDING_COOKIE, SESSION_COOKIE } from "../src/lib/cookies.ts";
import { codeAt, stepAt } from "../src/lib/totp.ts";
import { type RequestOptions, send, submit } from "./browser.ts";
import { startPanel } from "./panel.ts";

async function panelWith(t: TestContext) {
  const panel = await startPanel();
  t.after(panel.close);
  const press = (cookie: string, fields: Record<string, string>, options: RequestOptions = {}) => submit(`${panel.url}/cuenta`, fields, { headers: { cookie }, ...options });
  return {
    ...panel,
    /** Aprieta un botón de Mi cuenta. */
    press,
    myAccount: async (cookie: string) => (await send(`${panel.url}/cuenta`, { headers: { cookie } })).body,
    /** El primer paso del login, con la contraseña del dueño, que tiene el código activado. */
    password: (options?: RequestOptions) => submit(`${panel.url}/login`, { name: DEMO_OWNER, password: "demo" }, options),
    enterCode: (cookie: string, code: string, options?: RequestOptions) => submit(`${panel.url}/login/codigo`, { code }, { headers: { cookie }, ...options }),
    /** Empieza a activar el código y devuelve la pantalla con el QR. */
    begin: async (cookie: string) => {
      const { headers } = await press(cookie, { accion: "empezar-codigo", current: DEMO_PASSWORD });
      return (await send(panel.url + headers.location, { headers: { cookie } })).body;
    },
  };
}

/** La clave escrita, que se copia a mano. */
const writtenKey = (page: string) => /<code[^>]*>([A-Z2-7 ]+)</.exec(page)![1]!.replaceAll(" ", "");
/** El código de la app. `offset` es cuántos tramos después del de ahora. */
const appCode = (key: string, offset = 0) => codeAt(key, stepAt(Date.now()) + offset);

/** Lee el QR dibujado, como lo haría la cámara. */
function readQr(page: string): string | undefined {
  const [, size, path] = /viewBox="0 0 (\d+) \1"[^>]*><path fill="#000" d="([^"]+)"/.exec(page) ?? assert.fail("no hay QR");
  const [side, scale] = [Number(size), 4];
  const pixels = new Uint8ClampedArray((side * scale) ** 2 * 4).fill(255);
  for (const [, x, y] of path!.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let i = 0; i < scale ** 2; i++) {
      const pixel = (Number(y) * scale + Math.floor(i / scale)) * side * scale + Number(x) * scale + (i % scale);
      pixels.fill(0, pixel * 4, pixel * 4 + 3);
    }
  }
  return jsQR(pixels, side * scale, side * scale)?.data;
}

test("el QR y la clave escrita son los mismos, y se activa con un primer código", async (t) => {
  const { cookie, press, begin, myAccount } = await panelWith(t);
  const me = cookie(undefined, DEMO_NEWCOMER);
  const page = await begin(me);
  const key = writtenKey(page);
  const address = new URL(readQr(page)!);
  assert.deepEqual([address.host, decodeURIComponent(address.pathname)], ["totp", "/Panel de Minecraft:TintaRoja"]);
  assert.deepEqual(Object.fromEntries(address.searchParams), { secret: key, issuer: "Panel de Minecraft" });
  assert.doesNotMatch(page, /https?:\/\//);

  const wrong = await press(me, { accion: "activar-codigo", code: "000000" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body, /Ese código no es/);
  assert.equal(writtenKey(wrong.body), key);

  assert.equal((await press(me, { accion: "activar-codigo", code: appCode(key) })).status, 303);
  const done = await myAccount(me);
  assert.match(done, /Está activado/);
  assert.ok(!done.includes(key));
  // Ya activado, no se puede empezar de nuevo ni volver a ver la clave.
  assert.doesNotMatch(await begin(me), /<code/);
});

test("sin la contraseña no se empieza a activar, y equivocarse cuenta para los límites", async (t) => {
  const { cookie, press, myAccount } = await panelWith(t);
  const me = cookie(undefined, DEMO_NEWCOMER);
  assert.equal((await press(me, { accion: "empezar-codigo" })).status, 400);
  const wrong = await press(me, { accion: "empezar-codigo", current: "otra" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body, /La contraseña no es esa/);
  assert.doesNotMatch(wrong.body + (await myAccount(me)), /<code/);
  for (let i = 0; i < 3; i++) await press(me, { accion: "empezar-codigo", current: "otra" });
  assert.equal((await press(me, { accion: "empezar-codigo", current: DEMO_PASSWORD })).status, 429);
});

test("con el código activado, la contraseña sola no da acceso a nada", async (t) => {
  const { url, password, enterCode } = await panelWith(t);
  const first = await password();
  assert.deepEqual([first.status, first.headers.location], [303, "/login/codigo"]);
  assert.doesNotMatch(first.headers["set-cookie"]!.join(), new RegExp(SESSION_COOKIE.name));
  const pending = first.cookie!;
  for (const cookie of [pending, pending.replace(PENDING_COOKIE.name, SESSION_COOKIE.name)]) {
    assert.equal((await send(url, { headers: { cookie } })).headers.location, "/login");
    assert.equal((await send(`${url}/api/servers/1/events`, { headers: { cookie } })).status, 401);
  }
  assert.equal((await send(`${url}/login/codigo`)).headers.location, "/login");

  const entered = await enterCode(pending, appCode(DEMO_KEY));
  assert.deepEqual([entered.status, entered.headers.location], [303, "/"]);
  const session = entered.headers["set-cookie"]!.find((cookie) => cookie.startsWith(SESSION_COOKIE.name))!.split(";")[0]!;
  assert.equal((await send(url, { headers: { cookie: session } })).status, 200);
  // Lo que se usó para entrar ya no sirve.
  assert.equal((await enterCode(pending, appCode(DEMO_KEY, 1))).headers.location, "/login");
});

test("un código ya usado no sirve otra vez, ni a la vez desde dos lados", async (t) => {
  const { password, enterCode } = await panelWith(t);
  const [one, other] = [(await password()).cookie!, (await password()).cookie!];
  const code = appCode(DEMO_KEY);
  const replies = await Promise.all([enterCode(one, code), enterCode(other, code)]);
  assert.deepEqual(replies.map(({ status }) => status).sort(), [303, 401]);
  assert.equal((await enterCode((await password()).cookie!, code)).status, 401);
});

test("los códigos equivocados cuentan para los mismos límites que las contraseñas", async (t) => {
  const { password, enterCode, url } = await panelWith(t);
  // Poner bien la contraseña no borra los fallos: si no, se podrían probar códigos sin límite.
  const from = "127.0.0.6";
  const pending = (await password({ from })).cookie!;
  for (let i = 0; i < 4; i++) assert.equal((await enterCode(pending, "000000", { from })).status, 401);
  assert.equal((await enterCode(pending, appCode(DEMO_KEY), { from })).status, 429);
  assert.equal((await password({ from })).status, 429);

  // Van 5 fallos de la cuenta: con 15 más, vengan de donde vengan, no entra nadie más.
  const replies = await Promise.all(Array.from({ length: 20 }, (_, i) => enterCode(pending, "000000", { from: `127.0.5.${i + 1}` })));
  assert.deepEqual([401, 429].map((status) => replies.filter((reply) => reply.status === status).length), [15, 5]);
  assert.equal((await submit(`${url}/login`, { name: DEMO_OWNER, password: "demo" })).status, 429);
});

test("la demo dice el código, también si se entra varias veces seguidas", async (t) => {
  const { url, password, enterCode } = await panelWith(t);
  for (let i = 0; i < 2; i++) {
    const pending = (await password()).cookie!;
    const page = (await send(`${url}/login/codigo`, { headers: { cookie: pending } })).body;
    const code = /el código ahora es <strong>(\d{6})</.exec(page)?.[1] ?? assert.fail(page);
    assert.equal((await enterCode(pending, code)).status, 303);
  }
});

test("al activar el código se cierran las sesiones que entraron sin él, y ninguna otra ve la clave", async (t) => {
  const { url, cookie, press, begin } = await panelWith(t);
  const [me, other] = [cookie(undefined, DEMO_NEWCOMER), cookie(undefined, DEMO_NEWCOMER)];
  const key = writtenKey(await begin(me));
  const peek = await send(`${url}/cuenta?codigo`, { headers: { cookie: other } });
  assert.equal(peek.status, 200);
  assert.doesNotMatch(peek.body, /<code/);
  assert.equal((await press(other, { accion: "activar-codigo", code: appCode(key) })).status, 400);

  assert.equal((await press(me, { accion: "activar-codigo", code: appCode(key) })).status, 303);
  assert.equal((await send(url, { headers: { cookie: other } })).headers.location, "/login");
  assert.equal((await send(url, { headers: { cookie: me } })).status, 200);
});

test("ya activado, volver a activarlo no borra los intentos fallidos", async (t) => {
  const { cookie, press, begin } = await panelWith(t);
  const me = cookie(undefined, DEMO_NEWCOMER);
  const key = writtenKey(await begin(me));
  await press(me, { accion: "activar-codigo", code: appCode(key, -1) });
  for (let i = 0; i < 3; i++) await press(me, { accion: "desactivar-codigo", current: "otra" });
  assert.equal((await press(me, { accion: "activar-codigo", code: appCode(key) })).status, 400);
  await press(me, { accion: "desactivar-codigo", current: "otra" });
  assert.equal((await press(me, { accion: "desactivar-codigo", current: "otra" })).status, 429);
});

test("quien estaba entrando mientras se activaba no se saltea el código", async (t) => {
  const { url, cookie, press, begin } = await panelWith(t);
  const me = cookie(undefined, DEMO_NEWCOMER);
  const key = writtenKey(await begin(me));
  const entering = submit(`${url}/login`, { name: DEMO_NEWCOMER, password: "demo" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await press(me, { accion: "activar-codigo", code: appCode(key) })).status, 303);
  assert.equal((await entering).headers.location, "/login/codigo");
});

test("se desactiva con la contraseña, que cuenta para los límites", async (t) => {
  const { cookie, press, begin, myAccount, url } = await panelWith(t);
  const me = cookie(undefined, DEMO_NEWCOMER);
  await press(me, { accion: "activar-codigo", code: appCode(writtenKey(await begin(me))) });
  for (let i = 0; i < 4; i++) {
    const wrong = await press(me, { accion: "desactivar-codigo", current: "otra" });
    assert.deepEqual([wrong.status, /La contraseña no es esa/.test(wrong.body)], [400, true]);
  }
  assert.equal((await press(me, { accion: "desactivar-codigo", current: "otra" })).status, 400);
  assert.equal((await press(me, { accion: "desactivar-codigo", current: "demo" })).status, 429);
  assert.match(await myAccount(me), /Está activado/);
  assert.equal((await press(me, { accion: "desactivar-codigo", current: "demo" }, { from: "127.0.0.8" })).status, 303);
  assert.doesNotMatch(await myAccount(me), /Está activado/);
  assert.equal((await submit(`${url}/login`, { name: DEMO_NEWCOMER, password: "demo" })).headers.location, "/");
});

test("el admin no puede desactivarlo", async (t) => {
  const { cookie, press, myAccount } = await panelWith(t);
  const owner = cookie();
  assert.doesNotMatch(await myAccount(owner), /Desactivar/);
  assert.equal((await press(owner, { accion: "desactivar-codigo", current: "demo" })).status, 400);
  assert.match(await myAccount(owner), /Está activado/);
});
