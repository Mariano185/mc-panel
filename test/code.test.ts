import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import jsQR from "jsqr";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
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
    /** Empieza a activar el código y devuelve la pantalla con el QR. */
    begin: async (cookie: string) => {
      const { headers } = await press(cookie, { accion: "empezar-codigo" });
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
