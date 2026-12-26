import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { send, submit } from "./browser.ts";
import { startPanel } from "./panel.ts";

async function panelWith(t: TestContext) {
  const panel = await startPanel();
  t.after(panel.close);
  const [owner, newcomer] = [{ cookie: panel.cookie() }, { cookie: panel.cookie(undefined, DEMO_NEWCOMER) }];
  const page = `${panel.url}/servers/1/miembros`;
  const members = async (search = "") => (await send(page + search, { headers: owner })).body;
  return {
    ...panel,
    owner,
    newcomer,
    members,
    /** Aprieta un botón de Miembros. */
    press: (fields: Record<string, string>, headers = owner) => submit(page, fields, { headers }),
    /** Las direcciones de los enlaces con ese texto o esa descripción. */
    link: async (text: string) => new RegExp(`href="[^"]*(\\?[^"]*)"[^>]*>\\s*${text}`).exec(await members())?.[1] ?? new RegExp(`href="[^"]*(\\?[^"]*)"[^>]*aria-label="${text}"`).exec(await members())?.[1],
    status: async (path = "") => (await send(`${panel.url}/servers/1${path}`, { headers: newcomer })).status,
  };
}

/** El número de la cuenta, de `?sumar=2`. */
const idIn = (search: string | undefined) => /=(\d+)/.exec(search ?? "")?.[1] ?? assert.fail(`No hay enlace: ${search}`);

test("el dueño suma a una cuenta, y le cambia lo que ve", async (t) => {
  const { members, press, link, status } = await panelWith(t);
  const add = await link("Sumar a TintaRoja");
  const form = await members(add);
  assert.match(form, /Sumar a TintaRoja<\/h2>/);
  // Recién sumado ve Jugadores y Gráficos, salvo que el dueño lo cambie.
  const marked = [...form.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map(([input]) => [/name="(\w+)"/.exec(input)?.[1], /\schecked/.test(input), /\sdisabled/.test(input)]);
  assert.deepEqual(marked, [["players", true, false], ["charts", true, false], ["console", false, false], ...Array(3).fill([undefined, false, true])]);
  assert.equal(await status(), 404);

  const id = idIn(add);
  assert.equal((await press({ accion: "guardar", id, players: "on" })).status, 303);
  assert.deepEqual([await status(), await status("/jugadores"), await status("/graficos")], [200, 200, 404]);
  assert.match(await members(), /TintaRoja<[^]*Ve Jugadores<[^]*Ya están todas las cuentas/);

  const edit = await link("Cambiar los permisos de TintaRoja");
  assert.match(await members(edit), /Permisos de TintaRoja<\/h2>/);
  await press({ accion: "guardar", id: idIn(edit), charts: "on", console: "on" });
  assert.deepEqual([await status("/jugadores"), await status("/graficos"), await status("/consola")], [404, 200, 200]);
  assert.match(await members(), /Ve Gráficos, Consola</);
  await press({ accion: "guardar", id });
  assert.match(await members(), /Ve solo el Inicio</);
});

test("para sacar a alguien hay que confirmarlo, y se lo puede volver a sumar", async (t) => {
  const { members, press, link, status } = await panelWith(t);
  const add = await link("Sumar a TintaRoja");
  await press({ accion: "guardar", id: idIn(add) });
  const ask = await link("Sacar a TintaRoja");
  assert.match(await members(ask), /¿Sacar a TintaRoja del server\?/);
  assert.equal(await status(), 200);
  await press({ accion: "sacar", id: idIn(ask) });
  assert.equal(await status(), 404);
  assert.equal(await link("Sumar a TintaRoja"), add);
});

test("solo el dueño entra a Miembros", async (t) => {
  const { url, accounts, press, owner, newcomer, status, link } = await panelWith(t);
  const id = idIn(await link("Sumar a TintaRoja"));
  assert.equal((await press({ accion: "guardar", id }, newcomer)).status, 404);
  await press({ accion: "guardar", id, players: "on", charts: "on" });
  assert.equal(await status("/miembros"), 404);
  assert.equal((await press({ accion: "guardar", id, console: "on" }, newcomer)).status, 404);
  assert.equal(await status("/consola"), 404);
  assert.doesNotMatch((await send(`${url}/servers/1`, { headers: newcomer })).body, /miembros/);

  // Tampoco el admin, si el server es de otro.
  const db = openAccounts(accounts);
  db.prepare("UPDATE servers SET owner_id = ?").run(Number(id));
  db.close();
  assert.equal((await send(`${url}/servers/1/miembros`, { headers: owner })).status, 404);
  assert.equal(await status("/miembros"), 200);
});

test("no se puede sumar al dueño ni a una cuenta que no existe", async (t) => {
  const { press, members } = await panelWith(t);
  for (const id of ["1", "99", "", "x"]) {
    assert.equal((await press({ accion: "guardar", id, players: "on" })).status, 400, id);
    assert.doesNotMatch(await members(`?sumar=${id}`), /Sumar al server/);
  }
});
