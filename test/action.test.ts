import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { DEMO_MEMBER } from "../src/lib/demo.ts";
import { startPanel } from "./panel.ts";

async function panelWith(t: TestContext) {
  const server = new SimulatedServer({ seed: 1 });
  const panel = await startPanel({ server });
  t.after(panel.close);
  /** Hace el pedido como el navegador, con sesión y desde el mismo sitio. */
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`${panel.url}/api/servers/1/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: panel.url, cookie: panel.cookie(), ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, body: response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text() };
  };
  return { ...panel, server, post, state: async () => (await server.status()).state };
}

test("pasa la acción al agente, con sus parámetros", async (t) => {
  const { server, post } = await panelWith(t);
  assert.equal((await post({ action: "players.kick", params: { name: "ElZorro" } })).status, 200);
  assert.equal((await server.status()).playersOnline, 2);
  const list = await post({ action: "players.list" });
  assert.equal(list.body.data.length, 6);
});

test("sin sesión o desde otro sitio no pasa nada", async (t) => {
  const { server, post } = await panelWith(t);
  const noSession = await post({ action: "server.stop" }, { cookie: "" });
  assert.equal(noSession.status, 401);
  assert.match(noSession.body.error, /entrar con tu cuenta/);
  assert.equal((await post({ action: "server.stop" }, { origin: "https://ejemplo.com" })).status, 403);
  assert.equal((await post({ action: "server.stop" }, { origin: "null" })).status, 403);
  assert.equal((await server.status()).shutdown, null);
});

test("lo que no está en la lista cerrada, o viene mal armado, se rechaza con su motivo", async (t) => {
  const { post, state } = await panelWith(t);
  for (const [body, status, code] of [
    [{ action: "shell.run" }, 404, "unknown_action"],
    [{ action: "__proto__" }, 404, "unknown_action"],
    [{ action: "server.stop", params: { now: true } }, 400, "invalid_params"],
    [{ action: "players.kick", params: { name: "NoExiste" } }, 404, "not_found"],
    [{ action: "console.send", params: { command: "say hola\nstop" } }, 400, "invalid_params"],
    [{ action: "whitelist.enable" }, 409, "needs_confirmation"],
    [{ action: 7 }, 400, "invalid_request"],
    ["[]", 400, "invalid_request"],
    ["null", 400, "invalid_request"],
    ["hola", 400, "invalid_request"],
    ["", 400, "invalid_request"],
  ] as const) {
    const reply = await post(body);
    assert.deepEqual([reply.status, reply.body.code], [status, code], JSON.stringify(body));
    assert.ok(reply.body.error.length > 5);
  }
  assert.equal(await state(), "running");
});

test("en solo lectura, lo que cambia algo se rechaza con su motivo", async (t) => {
  const { post, stopAgent, startAgent } = await panelWith(t);
  await stopAgent();
  const server = new SimulatedServer({ seed: 1, readOnly: true });
  await startAgent(server);
  const { status, body } = await post({ action: "server.stop" });
  assert.deepEqual([status, body.code], [403, "read_only"]);
  assert.match(body.error, /solo lectura/);
  assert.equal((await server.status()).shutdown, null);
  assert.equal((await post({ action: "players.list" })).status, 200);
});

test("un comando escrito se manda sin confirmación, y si no se puede mandar dice por qué", async (t) => {
  const { server, post } = await panelWith(t);
  const lines = await post({ action: "console.send", params: { command: "say hola\r\nstop" } });
  assert.deepEqual([lines.status, lines.body.error], [400, "El comando tiene varias líneas. Va uno por vez, en una sola línea."]);
  assert.equal((await server.status()).shutdown, null);

  assert.equal((await post({ action: "console.send", params: { command: "/Stop" } })).status, 200);
  assert.equal((await server.status()).shutdown?.restart, false);
});

test("queda a nombre de la cuenta que entró, diga lo que diga el navegador", async (t) => {
  const { server, post, cookie } = await panelWith(t);
  const member = { cookie: cookie(undefined, DEMO_MEMBER) };
  const account = "MateAmargo";
  assert.equal((await post({ action: "server.stop", params: { account } }, member)).status, 400);
  assert.equal((await post({ action: "server.stop", params: { by: account } }, member)).status, 400);
  const lies = { action: "server.stop", account, by: account, id: 1, session: { account: { name: account } } };
  assert.equal((await post(lies, { ...member, "x-account": account, account })).status, 200);
  const { by, kind } = (await server.activity()).at(-1)!;
  assert.deepEqual([kind, by], ["stop", DEMO_MEMBER]);
});

test("la misma acción dos veces se hace una sola", async (t) => {
  const { server, post } = await panelWith(t);
  const replies = await Promise.all([post({ action: "server.stop" }), post({ action: "server.stop" })]);
  assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(replies.find(({ status }) => status === 409)!.body.error, "El server ya está por apagarse.");
  const lines = await server.consoleHistory();
  assert.equal(lines.filter(({ text }) => text.includes("en 10 segundos")).length, 1);
});

test("si el agente no está, lo dice", async (t) => {
  const { post, stopAgent } = await panelWith(t);
  await stopAgent();
  const { status, body } = await post({ action: "server.stop" });
  assert.deepEqual([status, body.code], [503, "unreachable"]);
  assert.match(body.error, /El agente no responde/);
});
