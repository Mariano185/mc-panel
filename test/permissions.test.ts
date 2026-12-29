import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type ActionName, actions } from "../agent/actions.ts";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { DEMO_MEMBER, DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { saveMember } from "../src/lib/members.ts";
import type { Permissions } from "../src/lib/permissions.ts";
import { send } from "./browser.ts";
import { startPanel } from "./panel.ts";
import { openTab } from "./tab.ts";

/** El panel con el server a nombre de otro: así el admin es alguien más. */
async function panelWith(t: TestContext) {
  const server = new SimulatedServer({ seed: 1 });
  const panel = await startPanel({ server });
  const db = openAccounts(panel.accounts);
  t.after(() => (db.close(), panel.close()));
  db.prepare("UPDATE servers SET owner_id = (SELECT id FROM accounts WHERE name = ?)").run(DEMO_NEWCOMER);
  const as = (name?: string) => {
    const cookie = panel.cookie(undefined, name);
    return {
      cookie,
      open: (path = "") => send(`${panel.url}/servers/1${path}`, { headers: { cookie } }),
      /** Pide una acción como el navegador. */
      ask: async (action: ActionName, params: object = {}) => {
        const headers = { cookie, origin: panel.url, "content-type": "application/json" };
        const { status, body } = await send(`${panel.url}/api/servers/1/action`, { method: "POST", headers, body: JSON.stringify({ action, params }) });
        return { status, ...(JSON.parse(body) as { code?: string; error?: string; data?: any }) };
      },
      openTab: () => openTab(t, panel, cookie),
    };
  };
  /** Una cuenta nueva, sumada al server con esos permisos. */
  const member = (can: Partial<Permissions> = {}, name = "Tincho_7") => {
    const { lastInsertRowid } = db.prepare("INSERT INTO accounts (name, password_hash, created_at) VALUES (?, '', 0)").run(name);
    saveMember(db, 1, Number(lastInsertRowid), { players: false, charts: false, console: false, ...can });
    return as(name);
  };
  return { ...panel, server, db, member, admin: as(), owner: as(DEMO_NEWCOMER) };
}

test("las acciones que cambian algo las puede pedir solo el dueño, y a los demás les llega que es solo para mirar", async (t) => {
  const { server, admin, owner } = await panelWith(t);
  for (const [action, { changes }] of Object.entries(actions)) {
    if (!changes) continue;
    const reply = await admin.ask(action as ActionName, { name: "ElZorro", command: "list" });
    assert.deepEqual([reply.status, reply.code], [403, "forbidden"], action);
  }
  assert.equal((await server.status()).playersOnline, 3);

  const notice = /Solo lectura: desde acá podés mirar/;
  const tab = await admin.openTab();
  assert.equal((await tab.next("snapshot")).snapshot.status.readOnly, true);
  assert.equal((await admin.ask("server.status")).data.readOnly, true);
  assert.match((await admin.open()).body, notice);

  assert.doesNotMatch((await owner.open()).body, notice);
  assert.equal((await owner.ask("server.stop")).status, 200);
  assert.equal((await tab.next("status")).status.readOnly, true);
});

/** Lo que se contesta de una pantalla que no existe. */
const NOT_HERE = /Acá no hay nada/;
/** Los enlaces del menú. */
const menu = (page: string) => [...page.split("</nav>")[0]!.matchAll(/<a href="\/servers\/1(?:\/(\w+))?"[^>]*class/g)].map(([, screen]) => screen ?? "");

test("el admin no lee la consola de un server que no es suyo: le llegan solo los globitos del chat", async (t) => {
  const { server, admin, owner } = await panelWith(t);
  await server.sendCommand("say secreto");
  server.chat("ElZorro", "hola a todos");
  const screen = await admin.open("/consola");
  assert.deepEqual([screen.status, NOT_HERE.test(screen.body)], [404, true]);
  assert.equal((await admin.ask("console.history")).code, "forbidden");
  const [tab, all] = [await admin.openTab(), await owner.openTab()];
  const texts = ({ snapshot }: any) => snapshot.console.map(({ text }: any) => text);
  assert.deepEqual(texts(await tab.next("snapshot")), ["hola a todos"], "del chat de antes, tampoco");
  assert.ok(texts(await all.next("snapshot")).includes("[Server] secreto"));
  await server.sendCommand("say otro secreto");
  server.chat("ElZorro", "chau");
  await tab.next("console", ({ line }) => line.text === "chau");
  assert.doesNotMatch(JSON.stringify(tab.events), /secreto/);

  assert.deepEqual(menu((await admin.open()).body), ["", "tramposos", "bitacora", "jugadores", "graficos"]);
  assert.deepEqual(menu((await owner.open()).body), ["", "tramposos", "bitacora", "consola", "jugadores", "graficos", "miembros"]);
  assert.equal((await owner.open("/consola")).status, 200);
});

test("sin Jugadores se ve quién está conectado, desde cuándo y si está en creativo, sin estadísticas ni baneos", async (t) => {
  const { url, server, member } = await panelWith(t);
  const [without, with_] = [member(), member({ players: true }, "Tincho_8")];
  assert.equal((await without.open()).status, 200);
  assert.equal((await without.open("/jugadores")).status, 404);
  for (const action of ["players.list", "whitelist.get"] as const) {
    assert.equal((await without.ask(action)).code, "forbidden");
    assert.equal((await with_.ask(action)).status, 200);
  }
  const [tab, all] = [await without.openTab(), await with_.openTab()];
  const { snapshot } = await tab.next("snapshot");
  assert.equal(snapshot.players.length, 3);
  for (const player of snapshot.players) assert.deepEqual(Object.keys(player).sort(), [...(player.name === "ElZorro" ? ["creative"] : []), "name", "since", "status"]);
  assert.equal(snapshot.whitelist, null);
  assert.equal((await all.next("snapshot")).snapshot.players.length, 6);
  await server.kick("ElZorro");
  assert.deepEqual((await tab.next("players")).players.map(({ status }: any) => status), ["online", "online"]);
  await server.addToWhitelist("ElZorro");
  await all.next("whitelist");
  assert.ok(!tab.events.some(({ type }) => type === "whitelist"));

  const home = (await without.open()).body;
  assert.ok(!menu(home).includes("jugadores"));
  assert.doesNotMatch(home, /playedMinutes|banned|\/jugadores/);
  assert.ok(menu((await with_.open()).body).includes("jugadores"));
  assert.match((await with_.open("/jugadores")).body, /RompeTodo99/);
  assert.match((await send(url, { headers: { cookie: without.cookie } })).body, /Sos miembro/);
});

test("la bitácora la ven todos los que entran al server, y nadie más", async (t) => {
  const { member, admin, db } = await panelWith(t);
  const everyone = member();
  const screen = await everyone.open("/bitacora");
  assert.equal(screen.status, 200);
  assert.match(screen.body, /ElZorro/);
  assert.equal((await everyone.ask("activity.page")).data.items.length, 50);
  assert.ok((await everyone.ask("activity.players")).data.includes("ElZorro"));

  // El admin entra porque administra el panel. Sin eso, es una cuenta más.
  assert.equal((await admin.open("/bitacora")).status, 200);
  db.exec("UPDATE accounts SET is_admin = 0");
  const [page, ask] = [await admin.open("/bitacora"), await admin.ask("activity.page")];
  assert.deepEqual([page.status, ask.status, ask.data], [404, 404, undefined]);
  assert.doesNotMatch(page.body, /ElZorro/);
});

test("el historial de tramposos lo ven todos los que entran al server, y nadie lo puede borrar", async (t) => {
  const { member, admin, db } = await panelWith(t);
  const everyone = member();
  const screen = await everyone.open("/tramposos");
  assert.equal(screen.status, 200);
  assert.match(screen.body, /ElZorro/);
  assert.equal((await everyone.ask("cheats.page")).data.items.at(-1).player, "ElZorro");
  assert.ok((await everyone.ask("cheats.players")).data.includes("ElZorro"));

  // Todo lo que el agente sabe hacer con las trampas es mostrarlas.
  assert.deepEqual(Object.keys(actions).filter((action) => action.startsWith("cheats.")).sort(), ["cheats.list", "cheats.page", "cheats.players"]);

  db.exec("UPDATE accounts SET is_admin = 0");
  const [page, ask] = [await admin.open("/tramposos"), await admin.ask("cheats.page")];
  assert.deepEqual([page.status, ask.status, ask.data], [404, 404, undefined]);
});

test("sin Gráficos se ve la última hora del Inicio y nada más", async (t) => {
  const { member } = await panelWith(t);
  const [without, with_] = [member(), member({ charts: true }, "Tincho_8")];
  assert.equal((await without.open("/graficos")).status, 404);
  assert.equal((await without.ask("metrics.history", { range: "30d" })).code, "forbidden");
  assert.ok((await without.ask("metrics.recent")).data.length > 50);
  assert.ok((await (await without.openTab()).next("snapshot")).snapshot.metrics.length > 50);
  assert.deepEqual(menu((await without.open()).body), ["", "tramposos", "bitacora"]);

  assert.equal((await with_.open("/graficos")).status, 200);
  assert.equal((await with_.ask("metrics.history", { range: "30d" })).status, 200);
  assert.deepEqual(menu((await with_.open()).body), ["", "tramposos", "bitacora", "graficos"]);
});

test("un miembro con Consola la lee entera, pero no manda comandos", async (t) => {
  const { server, member } = await panelWith(t);
  await server.sendCommand("say para todos");
  const reader = member({ console: true });
  assert.equal((await reader.open("/consola")).status, 200);
  assert.match(JSON.stringify(await (await reader.openTab()).next("snapshot")), /para todos/);
  assert.equal((await reader.ask("console.history")).status, 200);
  assert.equal((await reader.ask("console.send", { command: "list" })).code, "forbidden");
  assert.deepEqual(menu((await reader.open()).body), ["", "tramposos", "bitacora", "consola"]);
});

test("la demo trae un miembro que ve Jugadores y Gráficos, pero no la consola", async (t) => {
  const panel = await startPanel();
  t.after(panel.close);
  const home = await send(`${panel.url}/servers/1`, { headers: { cookie: panel.cookie(undefined, DEMO_MEMBER) } });
  assert.deepEqual(menu(home.body), ["", "tramposos", "bitacora", "jugadores", "graficos"]);
});

test("lo que ve un miembro en un server no vale en otro", async (t) => {
  const { url, db, member } = await panelWith(t);
  const { cookie } = member({ players: true, charts: true, console: true });
  db.prepare("INSERT INTO servers (owner_id, created_at) SELECT owner_id, 0 FROM servers").run();
  for (const path of ["", "/consola", "/jugadores", "/graficos"]) assert.equal((await send(`${url}/servers/2${path}`, { headers: { cookie } })).status, 404);
});
