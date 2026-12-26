import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { SESSION_COOKIE } from "../src/lib/cookies.ts";
import { LoginAttempts } from "../src/lib/login-attempts.ts";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { type RequestOptions, send, submit } from "./browser.ts";
import { everythingIn, startPanel } from "./panel.ts";

const DAY = 24 * 60 * 60 * 1000;

async function panelWith(t: TestContext, env: Record<string, string> = {}) {
  const panel = await startPanel({ env });
  t.after(panel.close);
  return {
    ...panel,
    get url() {
      return panel.url;
    },
    post: (path: string, { headers, ...options }: RequestOptions = {}) => send(panel.url + path, { method: "POST", headers: { origin: panel.url, ...headers }, ...options }),
    logIn: (password: string, { name = DEMO_NEWCOMER, ...options }: RequestOptions & { name?: string } = {}) => submit(`${panel.url}/login`, { name, password }, options),
    get: (path: string, cookie?: string) => send(panel.url + path, { headers: cookie ? { cookie } : {} }),
  };
}

/** Todas las rutas que existen, sacadas de los archivos: una pantalla nueva queda probada sola. */
async function allRoutes() {
  const files = await readdir("src/pages", { recursive: true });
  return files
    .filter((file) => /\.(astro|ts)$/.test(file))
    .map((file) => "/" + file.replace(/\.(astro|ts)$/, "").replace(/(^|\/)index$/, ""));
}

test("sin sesión, las páginas llevan al login y la API contesta 401", async (t) => {
  const { get, post } = await panelWith(t);
  const routes = (await allRoutes()).filter((route) => !["/login", "/login/codigo", "/invitacion/[secret]", "/clave/[secret]"].includes(route));
  assert.ok(routes.includes("/") && routes.some((route) => route.startsWith("/api/")));

  for (const route of [...routes, "/no-existe", "/login/otra", "/_image?href=/x.png", "/_server-islands/x", "/api/no-existe"]) {
    for (const reply of [await get(route), await post(route)]) {
      if (route.startsWith("/api/")) assert.equal(reply.status, 401, route);
      else assert.deepEqual([reply.status, reply.headers.location], [303, "/login"], route);
      assert.doesNotMatch(reply.body, /Paper|playersOnline/, route);
    }
  }
});

test("el login y sus archivos se ven sin sesión, y la demo dice su contraseña", async (t) => {
  const { get } = await panelWith(t);
  const page = await get("/login");
  assert.equal(page.status, 200);
  assert.match(page.body, /Entrá como <strong>MateAmargo<\/strong>.*La contraseña es <strong>demo<\/strong>/);
  const stylesheet = /href="(\/_astro\/[^"]+\.css)"/.exec(page.body)?.[1];
  assert.equal((await get(stylesheet!)).status, 200);
});

test("fuera de la demo, el login no habla de ella", async (t) => {
  const { get } = await panelWith(t, { PANEL_DEMO: "" });
  assert.doesNotMatch((await get("/login")).body, /demo/i);
});

test("entra con el nombre sin importar las mayúsculas", async (t) => {
  const { logIn } = await panelWith(t);
  for (const name of ["TintaRoja", "tintaroja", "TINTAROJA"]) assert.equal((await logIn("demo", { name })).status, 303, name);
});

test("un nombre que no existe recibe la misma respuesta que una contraseña equivocada, y tarda lo mismo", async (t) => {
  const { logIn } = await panelWith(t);
  const attempt = async (name: string, from: string) => {
    const start = performance.now();
    const { status, body } = await logIn("otra", { name, from });
    // Lo único distinto es el nombre que se escribió, que vuelve en el formulario.
    return { status, body: body.replace(`value="${name}"`, ""), ms: performance.now() - start };
  };
  const [existing, missing]: number[][] = [[], []];
  for (let i = 2; i < 7; i++) {
    const [wrong, unknown] = [await attempt("TintaRoja", `127.0.0.${i}`), await attempt("NoExiste", `127.0.1.${i}`)];
    assert.deepEqual([unknown.status, unknown.body], [401, wrong.body]);
    existing!.push(wrong.ms);
    missing!.push(unknown.ms);
  }
  const median = (times: number[]) => times.sort((a, b) => a - b)[2]!;
  assert.ok(median(missing!) > median(existing!) / 2, `${missing} contra ${existing}`);
});

test("entra con la contraseña y sale", async (t) => {
  const { get, post, logIn } = await panelWith(t);
  const wrong = await logIn("otra");
  assert.equal(wrong.status, 401);
  assert.equal(wrong.cookie, undefined);
  assert.match(wrong.body, /El nombre o la contraseña no son correctos/);

  const right = await logIn("demo");
  assert.deepEqual([right.status, right.headers.location], [303, "/"]);
  const attributes = right.headers["set-cookie"]![0]!;
  assert.match(attributes, /HttpOnly/i);
  assert.match(attributes, /SameSite=Lax/i);
  assert.match(attributes, /Max-Age=2592000/i);
  assert.doesNotMatch(attributes, /Secure/i);
  assert.equal((await get("/", right.cookie)).status, 200);
  assert.equal((await get("/login", right.cookie)).headers.location, "/");

  const out = await post("/logout", { headers: { cookie: right.cookie! } });
  assert.deepEqual([out.status, out.headers.location], [303, "/login"]);
  assert.match(out.headers["set-cookie"]![0]!, /^mc-panel-session=(deleted)?;/);
});

test("una cookie vencida, modificada o inventada no sirve", async (t) => {
  const { get, cookie } = await panelWith(t);
  const valid = cookie();
  assert.equal((await get("/", valid)).status, 200);
  assert.equal((await get("/", cookie(Date.now() - 30 * DAY + 60_000))).status, 200);
  const invalid = {
    vencida: cookie(Date.now() - 30 * DAY),
    "con una letra cambiada": valid.replace(/.$/, (last) => (last === "A" ? "B" : "A")),
    vacía: `${SESSION_COOKIE.name}=`,
    basura: `${SESSION_COOKIE.name}=hola.chau`,
  };
  for (const [name, value] of Object.entries(invalid)) assert.equal((await get("/", value)).status, 303, name);
});

test("la sesión sigue después de reiniciar el panel, y al salir deja de servir", async (t) => {
  const panel = await panelWith(t);
  const { cookie } = await panel.logIn("demo");
  await panel.restart();
  assert.equal((await panel.get("/", cookie)).status, 200);
  const other = (await panel.logIn("demo")).cookie!;
  await panel.post("/logout", { headers: { cookie: cookie! } });
  assert.equal((await panel.get("/", cookie)).status, 303);
  assert.equal((await panel.get("/", other)).status, 200);
});

test("con lo que hay en la base no se puede entrar", async (t) => {
  const { accounts, get, logIn } = await panelWith(t);
  const { cookie } = await logIn("demo");
  const saved = everythingIn(accounts);
  assert.match(saved, /MateAmargo/);
  assert.ok(!saved.includes(cookie!.split("=")[1]!));
  const hash = /"hash":"([^"]+)"/.exec(saved)![1];
  assert.equal((await get("/", `${SESSION_COOKIE.name}=${hash}`)).status, 303);
});

test("después de 5 fallos bloquea esa IP, aunque la contraseña esté bien", async (t) => {
  const { url, logIn } = await panelWith(t);
  for (let i = 0; i < 5; i++) assert.equal((await logIn("otra")).status, 401);

  const blocked = await logIn("demo");
  assert.equal(blocked.status, 429);
  assert.equal(blocked.cookie, undefined);
  assert.match(blocked.body, /Probá de nuevo en 15 minutos/);
  assert.ok(Number(blocked.headers["retry-after"]) > 890);
  assert.equal((await logIn("demo", { headers: { "x-forwarded-for": "203.0.113.9" } })).status, 429);

  assert.equal((await logIn("demo", { from: "127.0.0.2" })).status, 303, `${url} desde otra IP`);
});

test("muchos intentos a la vez no esquivan el bloqueo", async (t) => {
  const { logIn } = await panelWith(t);
  const replies = await Promise.all(Array.from({ length: 12 }, () => logIn("otra")));
  assert.equal(replies.filter((reply) => reply.status === 401).length, 5);
  assert.equal(replies.filter((reply) => reply.status === 429).length, 7);
});

/** Muchos intentos a la vez con el mismo nombre, cada uno desde otra IP. Devuelve cuántos dieron cada respuesta. */
async function fromManyAddresses(logIn: Awaited<ReturnType<typeof panelWith>>["logIn"], names: string[]) {
  const replies = await Promise.all(Array.from({ length: 25 }, (_, i) => logIn("otra", { name: names[i % names.length], from: `127.0.3.${i + 1}` })));
  return [401, 429].map((status) => replies.filter((reply) => reply.status === status).length);
}

test("después de 20 fallos bloquea la cuenta, vengan de donde vengan, y no cierra las sesiones abiertas", async (t) => {
  const { get, logIn } = await panelWith(t);
  const { cookie } = await logIn("demo");
  assert.deepEqual(await fromManyAddresses(logIn, ["TintaRoja", "tintaroja", "TINTAROJA"]), [20, 5]);

  const blocked = await logIn("demo", { from: "127.0.0.9" });
  assert.deepEqual([blocked.status, blocked.cookie], [429, undefined]);
  assert.match(blocked.body, /Probá de nuevo en 15 minutos/);
  assert.equal((await get("/", cookie)).status, 200);
});

/** La cookie que queda en el navegador donde se entró, y que no se borra al salir. */
const knownCookie = (reply: Awaited<ReturnType<typeof submit>>) => reply.headers["set-cookie"]!.find((cookie) => cookie.startsWith("mc-panel-known="))!.split(";")[0]!;

test("aunque otros bloqueen la cuenta, se entra desde un navegador donde ya se entró, que tiene su propio límite", async (t) => {
  const { logIn } = await panelWith(t);
  const [mine, foreign] = [knownCookie(await logIn("demo")), knownCookie(await logIn("demo", { name: "ElZorro" }))];
  const [cookie, invented] = [{ cookie: mine }, { cookie: mine.replace(/.$/, (last) => (last === "A" ? "B" : "A")) }];
  await fromManyAddresses(logIn, ["TintaRoja"]);
  for (const headers of [{ cookie: foreign }, invented]) assert.equal((await logIn("demo", { headers })).status, 429, headers.cookie);
  assert.equal((await logIn("demo", { headers: cookie })).status, 303);

  // Con ella tampoco se puede probar sin fin.
  const replies = await Promise.all(Array.from({ length: 25 }, (_, i) => logIn("otra", { headers: cookie, from: `127.0.5.${i + 1}` })));
  assert.deepEqual([401, 429].map((status) => replies.filter((reply) => reply.status === status).length), [20, 5]);
});

test("al cambiar la contraseña, el navegador donde se cambió sigue siendo conocido, y los demás no", async (t) => {
  const { url, logIn, cookie } = await panelWith(t);
  const before = knownCookie(await logIn("demo"));
  const password = "otra clave bien larga";
  const changed = await submit(`${url}/cuenta`, { accion: "contraseña", current: "demo", password }, { headers: { cookie: cookie(undefined, DEMO_NEWCOMER) } });
  await fromManyAddresses(logIn, ["TintaRoja"]);
  assert.equal((await logIn(password, { headers: { cookie: before } })).status, 429);
  assert.equal((await logIn(password, { headers: { cookie: knownCookie(changed) } })).status, 303);
});

test("un nombre que no existe se bloquea igual, y no molesta a los demás", async (t) => {
  const { logIn } = await panelWith(t);
  assert.deepEqual(await fromManyAddresses(logIn, ["NoExiste"]), [20, 5]);
  assert.equal((await logIn("demo", { from: "127.0.3.1" })).status, 303);
});

test("el bloqueo dura 15 minutos y entrar bien borra los fallos", () => {
  const MINUTE = 60_000;
  const attempts = new LoginAttempts();
  for (let i = 0; i < 5; i++) assert.equal(attempts.count("a", `Nombre${i}`, 0), 0);
  assert.equal(attempts.count("a", "Otro", 1 * MINUTE), 14 * MINUTE);
  assert.equal(attempts.count("a", "Otro", 15 * MINUTE), 0);

  for (let i = 0; i < 4; i++) attempts.count("b", "Otro", 0);
  attempts.succeed("Otro");
  for (let i = 0; i < 5; i++) assert.equal(attempts.count("b", "Otro", 0), 0);
  assert.equal(attempts.count("b", "Otro", 0), 15 * MINUTE);
});

test("entrar bien desde un navegador conocido no le da más intentos a los demás", () => {
  const attempts = new LoginAttempts();
  for (let i = 0; i < 20; i++) attempts.count(`ip${i}`, "Otro", 0);
  assert.equal(attempts.count("propia", "Otro", 0, true), 0);
  attempts.succeed("Otro", true);
  assert.notEqual(attempts.count("otra", "Otro", 0), 0);
});

test("entrar con la cuenta propia no borra los fallos con la de otro", () => {
  const attempts = new LoginAttempts();
  for (let i = 0; i < 4; i++) attempts.count("a", "Otro", 0);
  attempts.count("a", "Propia", 0);
  attempts.succeed("Propia");
  assert.equal(attempts.count("a", "Otro", 0), 0);
  assert.notEqual(attempts.count("a", "Otro", 0), 0);
});

test("los fallos de hace más de 15 minutos no cuentan", () => {
  const attempts = new LoginAttempts();
  for (let i = 0; i < 30; i++) assert.equal(attempts.count("a", "Otro", i * 4 * 60_000), 0);
});

test("rechaza lo que viene de otro origen y acepta el nombre con el que se abrió el panel", async (t) => {
  const { url, logIn, post } = await panelWith(t);
  for (const origin of ["http://otro.example", "null", "", url.replace(/\d+$/, "1")]) {
    assert.equal((await logIn("demo", { headers: { origin } })).status, 403, origin);
  }
  const { cookie } = await logIn("demo");
  assert.equal((await post("/logout", { headers: { cookie: cookie!, origin: "http://otro.example" } })).status, 403);

  const host = { host: "panel.example:1234", origin: "http://panel.example:1234" };
  assert.equal((await logIn("demo", { headers: host })).status, 303);
});

test("por HTTPS la cookie lleva Secure", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mc-panel-tls-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", key, "-out", cert]);
  const { url, logIn } = await panelWith(t, { SERVER_KEY_PATH: key, SERVER_CERT_PATH: cert });
  const secure = url.replace("http:", "https:");
  const reply = await logIn("demo", { headers: { origin: secure } });
  assert.match(reply.headers["set-cookie"]![0]!, /Secure/i);
});
