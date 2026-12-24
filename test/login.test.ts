import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { LoginAttempts } from "../src/lib/login-attempts.ts";
import { DEMO_PASSWORD_HASH } from "../src/lib/password.ts";
import { createSession } from "../src/lib/session.ts";
import { runPanel, startPanel } from "./panel.ts";

const DAY = 24 * 60 * 60 * 1000;

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
  /** La cookie de sesión que dejó, lista para volver a mandarla. */
  cookie: string | undefined;
}

type Options = { method?: string; headers?: Record<string, string>; body?: string; from?: string };

/** Un pedido como el del navegador, pero sin seguir redirecciones y pudiendo elegir la IP de origen. */
function send(url: string, { method = "GET", headers = {}, body, from }: Options = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const request = url.startsWith("https:") ? httpsRequest : httpRequest;
    const outgoing = request(url, { method, headers, localAddress: from, rejectUnauthorized: false }, (response) => {
      let text = "";
      response.setEncoding("utf8").on("data", (chunk) => (text += chunk));
      response.on("end", () => {
        const cookie = response.headers["set-cookie"]?.[0]?.split(";")[0];
        resolve({ status: response.statusCode!, headers: response.headers, body: text, cookie });
      });
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

async function panelWith(t: TestContext, env: Record<string, string> = {}) {
  const panel = await startPanel({ env });
  t.after(panel.close);
  const { url } = panel;
  const post = (path: string, { headers, ...options }: Options = {}) =>
    send(url + path, { method: "POST", headers: { origin: url, ...headers }, ...options });
  const logIn = (password: string, { headers, ...options }: Options = {}) =>
    post("/login", { headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams({ password }).toString(), ...options });
  const get = (path: string, cookie?: string) => send(url + path, { headers: cookie ? { cookie } : {} });
  return { url, get, post, logIn };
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
  const routes = (await allRoutes()).filter((route) => route !== "/login");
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
  assert.match(page.body, /la contraseña es <strong>demo<\/strong>/);
  const stylesheet = /href="(\/_astro\/[^"]+\.css)"/.exec(page.body)?.[1];
  assert.equal((await get(stylesheet!)).status, 200);
});

test("con otra contraseña, el login no habla de la demo", async (t) => {
  const { stdout } = spawnSync(process.execPath, ["scripts/password.ts"], { input: "una clave larga\n", encoding: "utf8" });
  const hash = /^PANEL_PASSWORD_HASH=(\S+)$/m.exec(stdout)![1]!;
  assert.doesNotMatch(stdout, /una clave larga/);

  const { get, logIn } = await panelWith(t, { PANEL_PASSWORD_HASH: hash });
  assert.doesNotMatch((await get("/login")).body, /demo/i);
  assert.equal((await logIn("demo")).status, 401);
  assert.equal((await logIn("una clave larga")).status, 303);
});

test("entra con la contraseña y sale", async (t) => {
  const { get, post, logIn } = await panelWith(t);
  const wrong = await logIn("otra");
  assert.equal(wrong.status, 401);
  assert.equal(wrong.cookie, undefined);
  assert.match(wrong.body, /contraseña no es correcta/);

  const right = await logIn("demo");
  assert.deepEqual([right.status, right.headers.location], [303, "/"]);
  const attributes = right.headers["set-cookie"]![0]!;
  assert.match(attributes, /HttpOnly/i);
  assert.match(attributes, /SameSite=Strict/i);
  assert.match(attributes, /Max-Age=2592000/i);
  assert.doesNotMatch(attributes, /Secure/i);
  assert.equal((await get("/", right.cookie)).status, 200);
  assert.equal((await get("/login", right.cookie)).headers.location, "/");

  const out = await post("/logout", { headers: { cookie: right.cookie! } });
  assert.deepEqual([out.status, out.headers.location], [303, "/login"]);
  assert.match(out.headers["set-cookie"]![0]!, /^mc-panel-session=(deleted)?;/);
});

test("una cookie vencida, modificada o firmada con otra contraseña no sirve", async (t) => {
  const { get } = await panelWith(t);
  const cookie = (value: string) => get("/", `mc-panel-session=${value}`);
  const valid = createSession(DEMO_PASSWORD_HASH, Date.now());
  assert.equal((await cookie(valid)).status, 200);

  const [expiry, signature] = valid.split(".") as [string, string];
  const other = DEMO_PASSWORD_HASH.replace(/.$/, (last) => (last === "A" ? "B" : "A"));
  const invalid = {
    vencida: createSession(DEMO_PASSWORD_HASH, Date.now() - 31 * DAY),
    "con el vencimiento cambiado": `${Number(expiry) + DAY}.${signature}`,
    "con la firma cambiada": `${expiry}.${signature.replace(/^./, (first) => (first === "A" ? "B" : "A"))}`,
    "sin firma": expiry,
    "firmada con otra contraseña": createSession(other, Date.now()),
    vacía: "",
    basura: "hola.chau",
  };
  for (const [name, value] of Object.entries(invalid)) assert.equal((await cookie(value)).status, 303, name);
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

test("el bloqueo dura 15 minutos y entrar bien borra los fallos", () => {
  const MINUTE = 60_000;
  const attempts = new LoginAttempts();
  for (let i = 0; i < 5; i++) assert.equal(attempts.count("a", 0), 0);
  assert.equal(attempts.count("a", 1 * MINUTE), 14 * MINUTE);
  assert.equal(attempts.count("a", 15 * MINUTE), 0);

  for (let i = 0; i < 4; i++) attempts.count("b", 0);
  attempts.succeed("b");
  for (let i = 0; i < 5; i++) assert.equal(attempts.count("b", 0), 0);
  assert.equal(attempts.count("b", 0), 15 * MINUTE);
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

test("sin una contraseña válida configurada no arranca y explica cómo crearla", async () => {
  for (const hash of [undefined, "", "demo", "scrypt:a:b"]) {
    const panel = await runPanel({ PANEL_PASSWORD_HASH: hash });
    await panel.close();
    assert.equal(panel.url, null);
    assert.equal(await panel.exited, 1);
    assert.match(panel.output(), /npm run password/);
  }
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
