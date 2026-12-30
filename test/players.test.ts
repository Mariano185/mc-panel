import assert from "node:assert/strict";
import { test } from "node:test";
import type { Player } from "../agent/minecraft-server.ts";
import { banText, emptyMessage, formatPlayed, playersSearch, playerStats, readAddress, statusText, unnamedWarning, visiblePlayers, whyNameOnly } from "../src/lib/players.ts";

const H = 3_600_000;
const NOW = 100 * H;

const player = (name: string, status: Player["status"], ago: number, played = 0, deaths = 0): Player => ({
  name, status, since: NOW - ago, ipKnown: false, ipBan: null, playedMinutes: played, deaths, walkedMeters: 0, mobKills: 0,
});

// Desordenados a propósito.
const PLAYERS: Player[] = [
  player("Viejo", "offline", 30 * H, 600, 2),
  player("baneadoHoy", "banned", 1 * H, 10, 1),
  player("recienLlegado", "online", 0.2 * H, 300, 7),
  player("seFueRecien", "offline", 0.5 * H, 90, 7),
  player("baneadoAntes", "banned", 50 * H, 5, 0),
  player("jugandoHaceRato", "online", 3 * H, 3000, 12),
];

const names = (view: Partial<Parameters<typeof visiblePlayers>[1]> = {}) =>
  visiblePlayers(PLAYERS, { order: "status", filter: "all", search: "", ...view }).map(({ name }) => name);

test("de entrada van los conectados, los desconectados del más reciente al más viejo y al final los baneados", () => {
  assert.deepEqual(names(), ["jugandoHaceRato", "recienLlegado", "seFueRecien", "Viejo", "baneadoHoy", "baneadoAntes"]);
});

test("por nombre va de la A a la Z sin importar las mayúsculas, y por tiempo o muertes, de más a menos", () => {
  assert.deepEqual(names({ order: "name" }), ["baneadoAntes", "baneadoHoy", "jugandoHaceRato", "recienLlegado", "seFueRecien", "Viejo"]);
  assert.deepEqual(names({ order: "played" }), ["jugandoHaceRato", "Viejo", "recienLlegado", "seFueRecien", "baneadoHoy", "baneadoAntes"]);
  // Con las mismas muertes desempata el estado, igual que de entrada.
  assert.deepEqual(names({ order: "deaths" }), ["jugandoHaceRato", "recienLlegado", "seFueRecien", "Viejo", "baneadoHoy", "baneadoAntes"]);
});

test("cada filtro deja solo a los de ese estado, en el mismo orden", () => {
  assert.deepEqual(names({ filter: "online" }), ["jugandoHaceRato", "recienLlegado"]);
  assert.deepEqual(names({ filter: "offline" }), ["seFueRecien", "Viejo"]);
  assert.deepEqual(names({ filter: "banned", order: "name" }), ["baneadoAntes", "baneadoHoy"]);
});

test("la búsqueda encuentra una parte del nombre, sin que importen las mayúsculas, las tildes ni los espacios de los costados", () => {
  assert.deepEqual(names({ search: "baneado" }), ["baneadoHoy", "baneadoAntes"]);
  assert.deepEqual(names({ search: "  VIÉ " }), ["Viejo"]);
  assert.deepEqual(names({ search: "hoy", filter: "online" }), []);
  assert.deepEqual(names({ search: "   " }), names());
});

test("si no se ve nadie, dice por qué", () => {
  const empty = (view: Partial<Parameters<typeof emptyMessage>[1]>, players = PLAYERS) =>
    emptyMessage(players, { order: "status", filter: "all", search: "", ...view });
  const nobodyBanned = PLAYERS.filter(({ status }) => status !== "banned");
  assert.equal(empty({ filter: "banned" }, nobodyBanned), "No hay jugadores baneados.");
  assert.equal(empty({ filter: "online" }, nobodyBanned.filter(({ status }) => status !== "online")), "No hay jugadores conectados.");
  assert.equal(empty({ filter: "offline" }, []), "Todavía no hay jugadores para mostrar.");
  assert.equal(empty({ search: "nadie" }), "Ningún jugador coincide con la búsqueda.");
  assert.equal(empty({ search: "nadie", filter: "online" }), "Ningún jugador coincide con la búsqueda.");
  assert.equal(empty({ search: "hoy", filter: "online" }), "Hay jugadores que coinciden, pero este filtro los oculta.");
});

test("si hay conectados que no se sabe quiénes son, avisa que la lista puede decir otra cosa", () => {
  assert.equal(unnamedWarning(0), null);
  assert.equal(unnamedWarning(1), "Hay 1 conectado que no se sabe quién es: en la lista puede figurar como desconectado.");
  assert.equal(unnamedWarning(3), "Hay 3 conectados que no se sabe quiénes son: en la lista pueden figurar como desconectados.");
});

test("el jugador elegido, el orden y el filtro salen de la dirección de la página, y lo que no se entiende queda como de entrada", () => {
  assert.deepEqual(readAddress(""), { player: null, order: "status", filter: "all" });
  assert.deepEqual(readAddress("?jugador=Lunita22&orden=nombre&filtro=baneados"), { player: "Lunita22", order: "name", filter: "banned" });
  assert.deepEqual(readAddress("?orden=tiempo&filtro=conectados"), { player: null, order: "played", filter: "online" });
  assert.deepEqual(readAddress("?jugador=&orden=status&filtro=all&otra=1"), { player: null, order: "status", filter: "all" });
  assert.deepEqual(readAddress("?orden=toString&filtro=__proto__"), { player: null, order: "status", filter: "all" });
});

test("la dirección solo lleva lo que no es de entrada, y se vuelve a leer igual", () => {
  assert.equal(playersSearch({}), "");
  assert.equal(playersSearch({ player: "MateAmargo" }), "?jugador=MateAmargo");
  const address = playersSearch({ player: "Cactus_7", order: "deaths", filter: "offline" });
  assert.equal(address, "?jugador=Cactus_7&orden=muertes&filtro=desconectados");
  assert.deepEqual(readAddress(new URL(address, "http://panel").search), { player: "Cactus_7", order: "deaths", filter: "offline" });
  assert.equal(playersSearch({ player: null, order: "status", filter: "all" }), "");
});

test("el tiempo jugado va en horas y minutos", () => {
  const cases: [number, string][] = [[0, "0 min"], [45, "45 min"], [60, "1 h"], [62 * 60, "62 h"], [200, "3 h 20 min"], [1312 * 60 + 5, "1.312 h 5 min"]];
  for (const [minutes, text] of cases) assert.equal(formatPlayed(minutes), text);
});

test("las estadísticas se leen en palabras, y si no hay, son ceros", () => {
  const stats = (changes: Partial<Player>) => playerStats({ ...player("alguien", "offline", H), ...changes }).map(({ label, value }) => `${label}: ${value}`);
  assert.deepEqual(stats({}), ["Tiempo jugado: 0 min", "Muertes: 0", "Distancia recorrida: 0 m", "Criaturas matadas: 0"]);
  assert.deepEqual(stats({ playedMinutes: 3725, deaths: 41, walkedMeters: 184_000, mobKills: 1312 }), [
    "Tiempo jugado: 62 h 5 min", "Muertes: 41", "Distancia recorrida: 184 km", "Criaturas matadas: 1.312",
  ]);
  const walked = (walkedMeters: number) => stats({ walkedMeters })[2];
  assert.equal(walked(850.4), "Distancia recorrida: 850 m");
  assert.equal(walked(999.7), "Distancia recorrida: 1 km");
  assert.equal(walked(8_460), "Distancia recorrida: 8,5 km");
  assert.equal(walked(1_250_300), "Distancia recorrida: 1.250 km");
});

test("dice por qué se banea solo el nombre, si no se puede banear también la IP", () => {
  const known: Player = { ...player("a", "online", H), ipKnown: true };
  assert.equal(whyNameOnly(known), null);
  assert.equal(whyNameOnly({ ...known, ipKnown: false }), "No se conoce su IP");
  assert.equal(whyNameOnly({ ...known, ipBan: "other" }), "Su IP ya está baneada por otro ban");
  assert.equal(whyNameOnly({ ...known, ipProblem: "shared" }), "El server ve a todos con la misma IP, la de Docker, y banearla los dejaría afuera");
  assert.equal(whyNameOnly({ ...known, ipProblem: "ipv6" }), "Su IP es IPv6, y Minecraft no deja banearla");
});

test("dice qué incluye el ban, sin mostrar nunca la IP", () => {
  const banned = (ipBan: Player["ipBan"], ipKnown = true) => ({ ...player("a", "banned", H), ipBan, ipKnown });
  const offline = (ipBan: Player["ipBan"]) => ({ ...player("a", "offline", H), ipBan, ipKnown: true });
  assert.equal(banText(banned("own")), "El ban también es por IP.");
  assert.equal(banText(banned("other")), "Su IP también está baneada, por otro ban.");
  assert.equal(banText(banned(null)), "El ban es solo por el nombre.");
  assert.equal(banText(banned(null, false)), "El ban es solo por el nombre: no se conoce su IP.");
  // Sin ban en el nombre, igual puede no entrar.
  assert.equal(banText(offline("own")), "Su IP sigue baneada: no puede entrar.");
  assert.equal(banText(offline("other")), "Su IP está baneada por otro ban: no puede entrar.");
  assert.equal(banText(offline(null)), null);
});

test("el estado dice desde cuándo", () => {
  assert.equal(statusText(player("a", "online", 2 * H + 600_000), NOW), "Conectado hace 2 h 10 min");
  assert.equal(statusText(player("a", "offline", 74 * H), NOW), "Desconectado hace 3 días 2 h");
  assert.equal(statusText(player("a", "banned", 30_000), NOW), "Baneado hace 30 s");
});
