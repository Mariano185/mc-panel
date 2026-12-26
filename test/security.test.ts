import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { DEMO_MEMBER, DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { send, submit } from "./browser.ts";
import { startPanel } from "./panel.ts";
import { eventually } from "./tab.ts";

let panel: Awaited<ReturnType<typeof startPanel>>;
before(async () => void (panel = await startPanel()));
after(() => panel.close());

test("la política de contenido solo deja lo que sale del panel, sin excepciones para código en línea", async () => {
  for (const path of ["/login", "/servers/1", "/servers/1/consola", "/servers/1/graficos", "/cuentas", "/cuenta", "/nada"]) {
    const { body, headers: answer } = await send(panel.url + path, path === "/login" ? {} : { headers: { cookie: panel.cookie() } });
    const policy = String(answer["content-security-policy"]);
    const directives = Object.fromEntries(policy.split(";").map((part) => part.trim().split(/\s+(.*)/s, 2)));
    assert.deepEqual([directives["default-src"], directives["base-uri"], directives["frame-ancestors"], directives["form-action"]], ["'none'", "'none'", "'none'", "'self'"], path);
    for (const name of ["script-src", "style-src"]) assert.match(directives[name]!, /^('self'|'sha256-[\w+/=]+'|\s)+$/, `${path} ${name}`);
    assert.doesNotMatch(policy, /unsafe|\*|https?:|data:/, path);
    assert.doesNotMatch(body, /<[^>]+\s(style|on\w+)=/, path);
  }
});

test("los encabezados de seguridad van en todas las respuestas, también en las que rechazan", async () => {
  const member = { cookie: panel.cookie(Date.now(), DEMO_NEWCOMER) };
  const answers = {
    "una página": await send(`${panel.url}/login`),
    "una redirección": await send(panel.url),
    "una página que no existe": await send(`${panel.url}/nada`, { headers: member }),
    "la API sin sesión": await send(`${panel.url}/api/servers/1/players`),
    "un pedido de otro sitio": await submit(`${panel.url}/login`, {}, { headers: { origin: "https://otro.example.com" } }),
  };
  assert.deepEqual(Object.values(answers).map(({ status }) => status), [200, 303, 404, 401, 403]);
  for (const [name, { headers }] of Object.entries(answers)) {
    assert.equal(headers["x-content-type-options"], "nosniff", name);
    assert.equal(headers["x-frame-options"], "DENY", name);
    // Los enlaces de invitación y de contraseña llevan el secreto en la dirección.
    assert.equal(headers["referrer-policy"], "same-origin", name);
    assert.equal(headers["cross-origin-opener-policy"], "same-origin", name);
    assert.match(String(headers["permissions-policy"]), /camera=\(\)/, name);
    assert.equal(headers["strict-transport-security"], undefined, `${name}: sin HTTPS no va`);
  }
});

test("con una dirección de afuera, el navegador queda avisado de usar siempre HTTPS", async (t) => {
  const outside = await startPanel({ env: { PANEL_URL: "https://panel.example.com" } });
  t.after(outside.close);
  assert.match(String((await send(`${outside.url}/login`)).headers["strict-transport-security"]), /^max-age=\d{8}$/);
});

test("cada cuenta tiene un tope de pedidos a la vez, y no frena a las demás", async (t) => {
  const server = new SimulatedServer({ seed: 1 });
  const { promise: hold, resolve: answer } = Promise.withResolvers<void>();
  const page = server.activityPage.bind(server);
  server.activityPage = async (...params) => (await hold, page(...params));
  const busy = await startPanel({ server });
  t.after(busy.close);
  const [owner, member] = [{ cookie: busy.cookie() }, { cookie: busy.cookie(undefined, DEMO_MEMBER) }];
  const ask = () => send(`${busy.url}/api/servers/1/action`, { method: "POST", headers: { ...owner, origin: busy.url }, body: JSON.stringify({ action: "activity.page" }) });

  let rejected = 0;
  const replies = Array.from({ length: 30 }, () => ask().then((reply) => (rejected += reply.status === 429 ? 1 : 0, reply)));
  const first = await Promise.race(replies);
  assert.deepEqual([first.status, JSON.parse(first.body)], [429, { error: "Estás pidiendo muchas cosas a la vez. Esperá un momento y probá de nuevo." }]);
  assert.equal((await send(`${busy.url}/cuenta`, { headers: owner })).status, 429);
  assert.equal((await send(`${busy.url}/cuenta`, { headers: member })).status, 200);
  // Los que no entraron se rechazan sin esperar a los que sí.
  await eventually(() => rejected === 20, "20 rechazados");
  answer();
  assert.equal((await Promise.all(replies)).filter(({ status }) => status === 200).length, 10);
  assert.equal((await ask()).status, 200);
});

test("un pedido enorme se rechaza y dice por qué", async () => {
  const { status, body } = await submit(`${panel.url}/login`, { name: "x".repeat(70_000), password: "x" });
  assert.deepEqual([status, body], [413, "El pedido es demasiado grande."]);
});
