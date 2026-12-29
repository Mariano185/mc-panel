import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActivityItem, ActivityKind } from "../agent/minecraft-server.ts";
import { ACTIVITY_LOG, describeActivity } from "../src/lib/activity.ts";
import { addRecent, filtersSearch, readFilters } from "../src/lib/logs.ts";

const activity = (...kinds: [ActivityKind, string?][]): ActivityItem[] => kinds.map(([kind, player], i) => ({ id: i + 1, at: i * 1000, kind, ...(player && { player }) }));
const texts = (list: ActivityItem[]) => describeActivity(list).map(({ player, text }) => (player ? `${player} ${text}` : text));

test("lo que va pasando se suma a lo leído, y si en el medio falta algo se lee de nuevo", () => {
  const items = (...ids: number[]) => ids.map((id) => ({ id }));
  const read = { items: items(10, 25), newest: 40, more: true };
  const all = () => true;
  assert.equal(addRecent(read, items(25, 40), all), read);
  // Los números pueden saltear: lo que importa es que lo último leído todavía esté entre lo reciente.
  assert.deepEqual(addRecent(read, items(25, 40, 77, 90), ({ id }) => id !== 77), { items: items(10, 25, 90), newest: 90, more: true });
  assert.equal(addRecent(read, items(77, 90), all), null);
  // Si no había nada, no falta nada: leer de nuevo no terminaría nunca.
  assert.deepEqual(addRecent({ items: [], newest: 0, more: false }, items(77), all), { items: items(77), newest: 77, more: false });
});

test("lo que hizo una cuenta desde el panel dice quién y a quién", () => {
  const done = (action: Omit<ActivityItem, "id" | "at" | "by">) => describeActivity([{ id: 1, at: 0, by: "MateAmargo", ...action }]).map(({ player, text }) => `${player} ${text}`)[0];
  assert.equal(done({ kind: "stop" }), "MateAmargo apagó el server");
  assert.equal(done({ kind: "kick", player: "Lunita22" }), "MateAmargo echó a Lunita22");
  assert.equal(done({ kind: "ban", player: "Lunita22" }), "MateAmargo baneó a Lunita22");
  assert.equal(done({ kind: "ban", player: "Lunita22", withIp: true }), "MateAmargo baneó a Lunita22 y a su IP");
  assert.equal(done({ kind: "unban", player: "Lunita22" }), "MateAmargo le sacó el ban a Lunita22");
  assert.equal(done({ kind: "whitelist_on" }), "MateAmargo prendió la lista blanca");
  assert.equal(done({ kind: "whitelist_off" }), "MateAmargo apagó la lista blanca");
  assert.equal(done({ kind: "whitelist_add", player: "Lunita22" }), "MateAmargo agregó a Lunita22 a la lista blanca");
  assert.equal(done({ kind: "whitelist_remove", player: "Lunita22" }), "MateAmargo sacó a Lunita22 de la lista blanca");
  assert.equal(done({ kind: "command", command: "say hola" }), 'MateAmargo mandó "say hola"');
  assert.equal(done({ kind: "command", command: "login", secret: true }), 'MateAmargo mandó un "login". Lo que escribió no se guarda: puede tener una contraseña');
});

test("lo más nuevo va primero, en palabras", () => {
  assert.deepEqual(texts(activity(["started"], ["join", "MateAmargo"], ["leave", "MateAmargo"], ["stopped"])), ["El server se apagó", "MateAmargo salió", "MateAmargo entró", "El server quedó listo"]);
});

test("una caída se cuenta junto con el arranque que le sigue", () => {
  const [entry, ...others] = describeActivity(activity(["join", "Lunita22"], ["crashed"], ["started"]));
  assert.equal(entry!.text, "El server se cayó y volvió solo");
  // Con la hora de la caída, que es lo que importa, y sin cambiar de renglón al volver.
  assert.deepEqual([entry!.id, entry!.at], [2, 1000]);
  assert.deepEqual(others.map(({ player, text }) => [player, text]), [["Lunita22", "entró"]]);
});

test("una caída se junta con su arranque aunque en el medio se anote quién salió", () => {
  assert.deepEqual(texts(activity(["crashed"], ["leave", "Lunita22"], ["started"])), ["Lunita22 salió", "El server se cayó y volvió solo"]);
});

test("mientras no volvió, una caída no dice que volvió", () => {
  assert.deepEqual(texts(activity(["crashed"])), ["El server se cayó"]);
  assert.deepEqual(texts(activity(["crashed"], ["start_failed"], ["started"])), ["El server quedó listo", "El server no logró arrancar", "El server se cayó"]);
  assert.deepEqual(texts(activity(["crashed"], ["crashed"], ["started"])), ["El server se cayó y volvió solo", "El server se cayó"]);
});

test("lo que sale mal también se cuenta", () => {
  assert.deepEqual(texts(activity(["stop_stuck"], ["stopped"])), ["El server se apagó", "El server no terminó de apagarse"]);
  assert.deepEqual(texts(activity(["not_responding"], ["stop_forced"])), ["El server se cortó a la fuerza", "El server dejó de contestar"]);
});

test("los filtros van y vuelven de la dirección, y lo que no se entiende no filtra", () => {
  for (const filters of [{}, { player: "ElZorro" }, { player: ".Pepe", kind: "server" }, { kind: "players" }] as const) assert.deepEqual(readFilters(ACTIVITY_LOG, filtersSearch(ACTIVITY_LOG, filters)), filters);
  assert.deepEqual(readFilters(ACTIVITY_LOG, "?jugador=%40a&ver=cualquiera"), {});
});
