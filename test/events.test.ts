import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { test, type TestContext } from "node:test";
import { ActionError } from "../agent/action-error.ts";
import type { ServerEvent } from "../agent/minecraft-server.ts";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { DEMO_MEMBER } from "../src/lib/demo.ts";
import { createPasswordLink } from "../src/lib/links.ts";
import { SESSION_SECONDS } from "../src/lib/session.ts";
import { send, submit } from "./browser.ts";
import { startPanel, stopServer, wait } from "./panel.ts";
import { eventually, openTab } from "./tab.ts";

/** Cuenta cuántos lo están escuchando. */
class CountingServer extends SimulatedServer {
  listeners = 0;
  override subscribe(listener: (event: ServerEvent) => void) {
    this.listeners++;
    const unsubscribe = super.subscribe(listener);
    return () => {
      this.listeners--;
      unsubscribe();
    };
  }
}

async function panelWith<S extends SimulatedServer>(t: TestContext, server: S) {
  const panel = await startPanel({ server });
  t.after(panel.close);
  return { ...panel, server };
}

test("manda primero la foto completa y después los cambios", async (t) => {
  const { server, ...panel } = await panelWith(t, new SimulatedServer({ seed: 1 }));
  await server.sendCommand("say antes");
  const tab = await openTab(t, panel);
  assert.match(tab.contentType!, /^text\/event-stream/);
  const { snapshot } = await tab.next("snapshot");
  assert.deepEqual(tab.events.slice(0, 2).map(({ type }) => type), ["access", "snapshot"]);
  assert.equal(snapshot.status.state, "running");
  assert.equal(snapshot.players.length, 6);
  assert.equal(snapshot.console.at(-1).text, "[Server] antes");
  assert.ok(snapshot.metrics.length > 50);
  assert.equal(snapshot.activity.at(-1).player, "ElZorro");
  assert.deepEqual(snapshot.whitelist, { enabled: false, names: [] });

  await server.sendCommand("say después");
  await tab.next("console", (event) => event.line.text === "[Server] después");
  await server.kick("ElZorro");
  await tab.next("players", (event) => event.players.some((player: any) => player.name === "ElZorro" && player.status === "offline"));
  await tab.next("activity", ({ item }) => item.kind === "leave" && item.player === "ElZorro");
  wait(server, 2);
  await tab.next("metrics");
  await server.addToWhitelist("MateAmargo");
  assert.deepEqual((await tab.next("whitelist")).whitelist, { enabled: false, names: ["MateAmargo"] });
});

test("la foto llega entera aunque la consola esté llena, y aunque sigan pasando cosas", async (t) => {
  const server = new SimulatedServer({ seed: 1 });
  // Lo más que guarda la consola, con lo que más ocupa al mandarlo.
  server.consoleHistory = async () => Array.from({ length: 100 }, (_, id) => ({ id, at: 0, kind: "info", text: '"'.repeat(10_000) }));
  const panel = await panelWith(t, server);
  const talking = setInterval(() => void server.sendCommand("say hola"), 1);
  t.after(() => clearInterval(talking));
  const tabs = await Promise.all(Array.from({ length: 5 }, () => openTab(t, panel)));
  for (const tab of tabs) {
    assert.equal((await tab.next("snapshot", undefined, 5000)).snapshot.console.length, 100);
    assert.ok(tab.events.every(({ type }) => type !== "agent_down"));
  }
});

test("una caída y un arranque fallido no parecen un apagado pedido", async (t) => {
  const { server, ...panel } = await panelWith(t, new SimulatedServer({ seed: 1 }));
  const tab = await openTab(t, panel);
  await tab.next("snapshot");

  server.crash();
  // El primer aviso ya tiene que decir que está volviendo a prender: si no, parece que ya volvió.
  const fallen = await tab.next("status");
  assert.equal(fallen.status.state, "starting");
  assert.ok(fallen.status.crashedAt);
  wait(server, 10);
  assert.ok((await tab.next("status", ({ status }) => status.state === "running")).status.crashedAt);

  await stopServer(server);
  assert.equal((await tab.next("status", ({ status }) => status.state === "stopping")).status.crashedAt, null);
  wait(server, 10);
  await tab.next("status", ({ status }) => status.state === "stopped");

  server.failNextStart();
  await server.start();
  wait(server, 10);
  assert.equal((await tab.next("status", ({ status }) => status.state === "problem")).status.problem, "start_failed");
});

test("no se pierden ni se repiten líneas al conectarse mientras pasan cosas", async (t) => {
  const { server, ...panel } = await panelWith(t, new SimulatedServer({ seed: 1 }));
  let writing = true;
  t.after(() => (writing = false));
  let last = 0;
  const writer = (async () => {
    while (writing) {
      await server.sendCommand(`say ${++last}`);
      await new Promise((resolve) => setImmediate(resolve));
    }
  })();
  const tabs = await Promise.all(Array.from({ length: 8 }, () => openTab(t, panel)));
  for (const tab of tabs) await tab.next("snapshot");
  writing = false;
  await writer;

  for (const tab of tabs) {
    // Cada foto y lo que llega después. Si la pestaña se atrasa mucho, el agente la corta y ella pide otra.
    const shown = () => {
      const runs: { snapshot: { id: number; text: string }[]; after: { id: number; text: string }[] }[] = [];
      for (const event of tab.events) {
        if (event.type === "snapshot") runs.push({ snapshot: event.snapshot.console, after: [] });
        if (event.type === "console") runs.at(-1)!.after.push(event.line);
      }
      return runs;
    };
    const lastShown = () => {
      const { snapshot, after } = shown().at(-1)!;
      return (after.at(-1) ?? snapshot.at(-1))!.text;
    };
    await eventually(() => lastShown() === `[Server] ${last}`, "la última línea", 10_000);
    for (const { snapshot, after } of shown()) {
      // La foto trae lo que guarda el agente: sin repetidas, aunque falten las que se fueron por el límite.
      const ids = snapshot.map(({ id }) => id);
      assert.deepEqual(ids, [...new Set(ids)].sort((a, b) => a - b));
      // Lo que llega después sigue justo donde terminó la foto.
      const first = ids.at(-1)! + 1;
      assert.deepEqual(after.map(({ id }) => id), Array.from({ length: after.length }, (_, i) => first + i));
    }
  }
});

test("si el agente se reinicia, avisa y manda otra foto", async (t) => {
  const { stopAgent, startAgent, ...panel } = await panelWith(t, new SimulatedServer({ seed: 1 }));
  const tab = await openTab(t, panel);
  await tab.next("snapshot");
  await stopAgent();
  await tab.next("agent_down");
  assert.equal(tab.ended, false);

  const restarted = new SimulatedServer({ seed: 2 });
  await restarted.sendCommand("say de vuelta");
  await startAgent(restarted);
  const { snapshot } = await tab.next("snapshot", undefined, 3000);
  assert.deepEqual(snapshot.console.slice(-2).map((line: any) => line.text), ["say de vuelta", "[Server] de vuelta"]);
  await restarted.kick("ElZorro");
  await tab.next("players");
  assert.equal(tab.events.filter((event) => event.type === "agent_down").length, 1);
});

test("al cerrar las pestañas se liberan las conexiones con el agente", async (t) => {
  const { server, ...panel } = await panelWith(t, new CountingServer({ seed: 1 }));
  const tabs = await Promise.all(Array.from({ length: 5 }, () => openTab(t, panel)));
  for (const tab of tabs) await tab.next("snapshot");
  assert.equal(server.listeners, 5);
  for (const tab of tabs.slice(1)) tab.close();
  await eventually(() => server.listeners === 1, "cuatro conexiones cerradas");
  await fetch(`${panel.url}/api/servers/1/events`, { method: "HEAD", headers: { cookie: panel.cookie() } });
  assert.equal(server.listeners, 1);
  tabs[0]!.close();
  await eventually(() => server.listeners === 0, "todas cerradas");
});

test("cada cuenta tiene un tope de pestañas, y al cerrar una entra otra", async (t) => {
  const { server, ...panel } = await panelWith(t, new CountingServer({ seed: 1 }));
  const cookie = panel.cookie();
  const tabs = await Promise.all(Array.from({ length: 20 }, () => openTab(t, panel, cookie)));
  // Con otra sesión de la misma cuenta, es el mismo tope.
  for (const other of [cookie, panel.cookie()]) assert.equal((await openTab(t, panel, other)).status, 429);
  assert.equal((await openTab(t, panel, panel.cookie(undefined, DEMO_MEMBER))).status, 200);
  tabs[0]!.close();
  await eventually(() => server.listeners === 20, "una menos");
  assert.equal((await openTab(t, panel, cookie)).status, 200);
});

test("tampoco quedan conexiones si el navegador se va antes de la respuesta", async (t) => {
  const { server, ...panel } = await panelWith(t, new CountingServer({ seed: 1 }));
  const { hostname, port } = new URL(panel.url);
  const leaveAtOnce = () => new Promise<void>((resolve) => {
    const socket = connect(Number(port), hostname, () => {
      const request = `GET /api/servers/1/events HTTP/1.1\r\nHost: ${hostname}:${port}\r\nCookie: ${panel.cookie()}\r\n\r\n`;
      socket.write(request, () => socket.destroy());
    });
    socket.on("close", () => resolve());
  });
  for (let round = 0; round < 5; round++) await Promise.all(Array.from({ length: 40 }, leaveAtOnce));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(server.listeners, 0);
});

test("a quien no lee lo que le llega se lo corta, y no junta datos en memoria sin fin", async (t) => {
  const server = new CountingServer({ seed: 1 });
  const panel = await panelWith(t, server);
  const { hostname, port } = new URL(panel.url);
  const socket = connect(Number(port), hostname);
  t.after(() => socket.destroy());
  socket.on("error", () => {});
  socket.write(`GET /api/servers/1/events HTTP/1.1\r\nHost: ${hostname}:${port}\r\nCookie: ${panel.cookie()}\r\n\r\n`);
  // Lee el principio y después nada más.
  await once(socket, "readable");
  const reader = await openTab(t, panel);
  await reader.next("snapshot");
  assert.equal(server.listeners, 2);
  // 30 MB, más de lo que guarda la red por su cuenta. Se espera al que sí lee, para que no sea el agente el que corta por apuro.
  for (let i = 0; i < 100; i++) {
    for (let j = 0; j < 30; j++) await server.sendCommand(`say ${i}-${j} ${"x".repeat(10_000)}`);
    await reader.next("console", ({ line }) => line.text.startsWith(`[Server] ${i}-29 `), 5000);
  }
  await eventually(() => server.listeners === 1, "cortado", 10_000);
  // Si hubiera sido el agente, el panel ya lo estaría siguiendo de nuevo.
  await new Promise((resolve) => setTimeout(resolve, 2000));
  assert.deepEqual([server.listeners, reader.ended], [1, false]);
});

test("si falla una parte de la foto, la vuelve a pedir", async (t) => {
  let failures = 1;
  class FlakyServer extends SimulatedServer {
    override async recentMetrics() {
      if (failures-- > 0) throw new ActionError("internal", "Se rompió a propósito.");
      return super.recentMetrics();
    }
  }
  const panel = await panelWith(t, new FlakyServer({ seed: 1 }));
  const tab = await openTab(t, panel);
  await tab.next("agent_down");
  await tab.next("snapshot", undefined, 3000);
});

test("si el agente deja de contestar sin cortarse, también avisa", async (t) => {
  class FreezableServer extends SimulatedServer {
    frozen = false;
    override status() {
      return this.frozen ? new Promise<never>(() => {}) : super.status();
    }
  }
  const { server, ...panel } = await panelWith(t, new FreezableServer({ seed: 1 }));
  const tab = await openTab(t, panel);
  await tab.next("snapshot");
  server.frozen = true;
  await tab.next("agent_down", undefined, 20_000);
  server.frozen = false;
  await tab.next("snapshot", undefined, 20_000);
  assert.equal(tab.events.filter((event) => event.type === "agent_down").length, 1);
});

test("cuando vence la sesión se cortan los eventos", async (t) => {
  const { server, ...panel } = await panelWith(t, new CountingServer({ seed: 1 }));
  const almostExpired = panel.cookie(Date.now() - SESSION_SECONDS * 1000 + 1000);
  const tab = await openTab(t, panel, almostExpired);
  const fresh = await openTab(t, panel);
  await tab.next("snapshot");
  await eventually(() => tab.ended, "el corte", 2000);
  assert.equal((await openTab(t, panel, almostExpired)).status, 401);
  assert.equal(fresh.ended, false);
  assert.equal(server.listeners, 1);
});

test("cuando se cierra una sesión se cortan sus eventos en el momento, y los de las demás no", async (t) => {
  const { server, ...panel } = await panelWith(t, new CountingServer({ seed: 1 }));
  const db = openAccounts(panel.accounts);
  t.after(() => db.close());
  const [leaving, staying] = [panel.cookie(), panel.cookie()];
  const [left, stayed] = [await openTab(t, panel, leaving), await openTab(t, panel, staying)];
  await send(`${panel.url}/logout`, { method: "POST", headers: { cookie: leaving, origin: panel.url } });
  await eventually(() => left.ended, "el corte al salir");
  assert.equal(stayed.ended, false);

  const { id } = db.prepare("SELECT id FROM accounts WHERE is_admin = 1").get() as { id: number };
  assert.equal((await submit(panel.url + createPasswordLink(db, id), { password: "una clave bien larga" })).status, 303);
  await eventually(() => stayed.ended, "el corte al cambiar la contraseña");
  await eventually(() => server.listeners === 0, "el agente las suelta");
});

test("al cerrar una sesión desde Mi cuenta se cortan sus datos en vivo", async (t) => {
  const panel = await panelWith(t, new SimulatedServer({ seed: 1 }));
  const [here, other] = [panel.cookie(), panel.cookie(Date.now() - 60_000)];
  const [mine, closed] = [await openTab(t, panel, here), await openTab(t, panel, other)];
  const page = (await send(`${panel.url}/cuenta`, { headers: { cookie: here } })).body;
  await submit(`${panel.url}/cuenta`, { accion: "cerrar", id: /name="id" value="(\d+)"/.exec(page)![1]! }, { headers: { cookie: here } });
  await eventually(() => closed.ended, "el corte");
  assert.equal(mine.ended, false);
});

test("manda un latido cada 20 segundos", async (t) => {
  const panel = await panelWith(t, new SimulatedServer({ seed: 1 }));
  const tab = await openTab(t, panel);
  const start = Date.now();
  await tab.next("ping", undefined, 22_000);
  assert.ok(Date.now() - start > 18_000);
});
