import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { type ActionName, actions } from "../agent/actions.ts";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { addDemoAccounts, DEMO_MEMBER, DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { listPeople, saveMember } from "../src/lib/members.ts";
import { NOTHING, type Permission, type Permissions } from "../src/lib/permissions.ts";
import { send, submit } from "./browser.ts";
import { startPanel } from "./panel.ts";
import { eventually, openTab } from "./tab.ts";

/** El panel con el server a nombre de otro: así el admin es alguien más. */
async function panelWith(t: TestContext, options: { readOnly?: boolean } = {}) {
  const server = new SimulatedServer({ seed: 1, ...options });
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
    saveMember(db, 1, Number(lastInsertRowid), { ...NOTHING, ...can });
    return as(name);
  };
  return { ...panel, server, db, as, member, admin: as(), owner: as(DEMO_NEWCOMER) };
}

/** Lo que cambia algo en el server, y el permiso que pide. Está escrito aparte del panel a propósito: si alguno cambia, esta prueba lo dice. */
const CHANGES: Partial<Record<ActionName, Permission>> = {
  "server.start": "power", "server.stop": "power", "server.restart": "power",
  "players.kick": "moderate", "players.ban": "moderate", "players.unban": "moderate",
  "whitelist.enable": "moderate", "whitelist.disable": "moderate", "whitelist.add": "moderate", "whitelist.remove": "moderate",
  "console.send": "commands",
};

test("cada acción que cambia algo la pide solo quien tiene su permiso, aunque mande el pedido a mano", async (t) => {
  // En solo lectura el agente rechaza todo lo que le llega: así se sabe qué dejó pasar el panel, sin hacer nada de verdad.
  const { member, admin, owner, as, db } = await panelWith(t, { readOnly: true });
  const reached = async (who: ReturnType<typeof as>, action: string, params?: object) => {
    const { status, code } = await who.ask(action as ActionName, params);
    assert.ok(code === "read_only" || code === "forbidden" || status === 404, `${action}: ${status} ${code}`);
    return code === "read_only";
  };
  const members = (Object.keys(NOTHING) as Permission[]).map((permission, i) => [permission, member({ [permission]: true }, `Tincho_${i}`)] as const);
  db.prepare("INSERT INTO accounts (name, password_hash, created_at) VALUES ('Extraña', '', 0)").run();
  const stranger = as("Extraña");
  for (const [action, { changes }] of Object.entries(actions)) {
    if (!changes) continue;
    const needs = CHANGES[action as ActionName];
    assert.equal(await reached(owner, action), true, `${action}, el dueño`);
    assert.equal(await reached(admin, action), needs === "power", `${action}, el admin`);
    assert.equal((await stranger.ask(action as ActionName)).status, 404, `${action}, alguien que no está en el server`);
    for (const [permission, who] of members) assert.equal(await reached(who, action), needs === permission, `${action}, con el permiso ${permission}`);
  }
});

test("una acción que no está en la lista de permisos no la puede pedir nadie más que el dueño", async (t) => {
  const { member, admin, owner } = await panelWith(t);
  const everything = member(Object.fromEntries(Object.keys(NOTHING).map((permission) => [permission, true])));
  const unlisted = "server.wipe" as ActionName;
  assert.deepEqual([(await everything.ask(unlisted)).code, (await admin.ask(unlisted)).code], ["forbidden", "forbidden"]);
  // Al dueño le contesta el agente, que tampoco la conoce.
  assert.equal((await owner.ask(unlisted)).code, "unknown_action");
});

test("los que ya eran miembros antes de que existieran estos permisos no pueden cambiar nada", async (t) => {
  const path = join(mkdtempSync(join(tmpdir(), "mc-panel-")), "cuentas.sqlite");
  t.after(() => rmSync(dirname(path), { recursive: true }));
  // Como la dejó la versión anterior: sin las columnas de lo que hace cada uno.
  const before = openAccounts(path);
  addDemoAccounts(before);
  before.exec("DROP TABLE members; CREATE TABLE members (server_id INTEGER NOT NULL, account_id INTEGER NOT NULL, sees_players INTEGER NOT NULL, sees_charts INTEGER NOT NULL, sees_console INTEGER NOT NULL, PRIMARY KEY (server_id, account_id)) STRICT");
  before.exec("INSERT INTO members VALUES (1, 2, 1, 1, 1); PRAGMA user_version = 14");
  before.close();
  const db = openAccounts(path);
  t.after(() => db.close());
  assert.deepEqual(listPeople(db, 1)[0]!.can, { ...NOTHING, players: true, charts: true, console: true });
  // Y si se vuelve atrás, la versión anterior sigue pudiendo sumar gente.
  db.exec("INSERT INTO members (server_id, account_id, sees_players, sees_charts, sees_console) VALUES (1, 3, 1, 0, 0)");
  assert.deepEqual(listPeople(db, 1)[1]!.can, { ...NOTHING, players: true });
});

test("manejar jugadores incluye verlos", async (t) => {
  const { member, db } = await panelWith(t);
  const helper = member({ moderate: true });
  assert.equal((await helper.open("/jugadores")).status, 200);
  assert.equal((await helper.ask("players.kick", { name: "ElZorro" })).status, 200);
  // La versión anterior no conoce el permiso nuevo: si con ella se le saca ver Jugadores, tampoco los maneja al volver a actualizar.
  db.exec("UPDATE members SET sees_players = 0");
  assert.equal((await helper.ask("players.kick", { name: "Lunita22" })).code, "forbidden");
});

test("a quien no puede cambiar nada le llega que es solo para mirar", async (t) => {
  const { member, owner } = await panelWith(t);
  const reader = member({ players: true, charts: true, console: true });
  const notice = /Solo lectura: desde acá podés mirar/;
  const tab = await reader.openTab();
  assert.equal((await tab.next("snapshot")).snapshot.status.readOnly, true);
  assert.equal((await reader.ask("server.status")).data.readOnly, true);
  assert.match((await reader.open()).body, notice);

  const helper = member({ power: true }, "Tincho_8");
  assert.equal((await helper.ask("server.status")).data.readOnly, false);
  assert.doesNotMatch((await helper.open()).body, notice);
  assert.doesNotMatch((await owner.open()).body, notice);
  assert.equal((await helper.ask("server.stop")).status, 200);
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

test("los comandos de la bitácora le llegan solo a quien ve la consola", async (t) => {
  const { server, member, admin, owner } = await panelWith(t);
  server.recordAction({ kind: "command", command: "say secreto", by: "Otra_99" });
  const everythingElse = { players: true, charts: true, power: true, moderate: true };
  const hidden = /secreto|Otra_99/;
  for (const who of [admin, member(everythingElse)]) {
    const tab = await who.openTab();
    const first = await tab.next("snapshot");
    server.recordAction({ kind: "command", command: "say secreto", by: "Otra_99" });
    server.recordAction({ kind: "stop", by: "Visible_1" });
    const seen = [first, await tab.next("activity"), (await who.open()).body, (await who.open("/bitacora")).body, (await who.open("/bitacora?ver=comandos")).body];
    for (const params of [{}, { kind: "commands" }, { kind: "panel" }, { player: "Otra_99" }, { commands: false }]) seen.push(await who.ask("activity.page", params));
    seen.push(await who.ask("activity.players"), await who.ask("activity.list"));
    for (const [i, thing] of seen.entries()) assert.doesNotMatch(typeof thing === "string" ? thing : JSON.stringify(thing), hidden, `${i}`);
    assert.match(JSON.stringify(seen), /Visible_1/);
    for (const action of ["activity.page", "activity.players", "activity.list"] as const) {
      for (const commands of [true, 1, "true"]) assert.equal((await who.ask(action, { commands })).code, "forbidden", `${action} ${commands}`);
    }
  }

  const reader = member({ console: true }, "Tincho_8");
  for (const who of [owner, reader]) {
    const tab = await who.openTab();
    assert.match(JSON.stringify((await tab.next("snapshot")).snapshot.activity), hidden);
    server.recordAction({ kind: "command", command: "say otra cosa", by: "Otra_99" });
    assert.equal((await tab.next("activity")).item.command, "say otra cosa");
    assert.match((await who.open("/bitacora")).body, hidden);
    assert.match(JSON.stringify(await who.ask("activity.page", { commands: true })), hidden);
  }
});

test("sacar el permiso de ver la consola saca también los comandos, en el momento", async (t) => {
  const { url, server, member, owner, db } = await panelWith(t);
  const reader = member({ console: true });
  const tab = await reader.openTab();
  await tab.next("snapshot");
  const { id } = db.prepare("SELECT id FROM accounts WHERE name = 'Tincho_7'").get() as { id: number };
  await submit(`${url}/servers/1/miembros`, { accion: "guardar", id: String(id) }, { headers: { cookie: owner.cookie } });
  await eventually(() => tab.ended, "el corte");
  server.recordAction({ kind: "command", command: "say secreto", by: "Otra_99" });
  assert.equal((await reader.ask("activity.page", { commands: true })).code, "forbidden");
  assert.doesNotMatch((await reader.open("/bitacora")).body, /secreto|Otra_99/);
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

test("mandar comandos incluye ver la consola", async (t) => {
  const { server, member } = await panelWith(t);
  const helper = member({ commands: true });
  assert.equal((await helper.open("/consola")).status, 200);
  assert.equal((await helper.ask("console.send", { command: "say hola" })).status, 200);
  assert.ok((await server.consoleHistory()).some(({ text }) => text === "[Server] hola"));
});

test("escribir stop o restart en la consola pide además el permiso de prender y apagar", async (t) => {
  const { server, member, admin } = await panelWith(t);
  const [writer, both] = [member({ commands: true }), member({ commands: true, power: true }, "Tincho_8")];
  for (const command of ["stop", "restart", " /STOP ", "minecraft:stop", "/ Bukkit:Restart ya"]) {
    const { code, error } = await writer.ask("console.send", { command });
    assert.deepEqual([code, error], ["forbidden", "Para apagar o reiniciar hace falta también el permiso de prender y apagar."], command);
  }
  // Prender y apagar solo tampoco alcanza para escribir.
  assert.equal((await admin.ask("console.send", { command: "stop" })).code, "forbidden");
  assert.equal((await server.status()).shutdown, null);
  assert.equal((await both.ask("console.send", { command: "stop" })).status, 200);
  assert.equal((await server.status()).shutdown?.restart, false);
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

test("la demo trae un miembro que ve Jugadores y Gráficos y puede prender y apagar, pero no ve la consola", async (t) => {
  const panel = await startPanel();
  t.after(panel.close);
  const home = await send(`${panel.url}/servers/1`, { headers: { cookie: panel.cookie(undefined, DEMO_MEMBER) } });
  assert.deepEqual(menu(home.body), ["", "tramposos", "bitacora", "jugadores", "graficos"]);
  assert.match(home.body, /data-access="member players charts power"/);
});

test("lo que ve un miembro en un server no vale en otro", async (t) => {
  const { url, db, member } = await panelWith(t);
  const { cookie } = member({ players: true, charts: true, console: true });
  db.prepare("INSERT INTO servers (owner_id, created_at) SELECT owner_id, 0 FROM servers").run();
  for (const path of ["", "/consola", "/jugadores", "/graficos"]) assert.equal((await send(`${url}/servers/2${path}`, { headers: { cookie } })).status, 404);
});
