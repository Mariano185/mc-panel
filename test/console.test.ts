import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConsoleLine, ServerState } from "../agent/minecraft-server.ts";
import { type ConsoleView, emptyMessage, visibleLines, whyNoCommands } from "../src/lib/console.ts";

const LINES: ConsoleLine[] = [
  { id: 1, at: 1, kind: "info", text: 'Done (5.932s)! For help, type "help"' },
  { id: 2, at: 2, kind: "join", text: "MateAmargo joined the game", player: "MateAmargo" },
  { id: 3, at: 3, kind: "chat", text: "encontré diamantes", player: "MateAmargo" },
  { id: 4, at: 4, kind: "rcon", text: "Rcon issued server command: /list" },
  { id: 5, at: 5, kind: "warning", text: "Can't keep up! Is the server overloaded? Running 2500ms or 50 ticks behind" },
  { id: 6, at: 6, kind: "command", text: "Lunita22 issued server command: /home", player: "Lunita22" },
  { id: 7, at: 7, kind: "chat", text: "a dormir", player: "Lunita22" },
  { id: 8, at: 8, kind: "leave", text: "Lunita22 left the game", player: "Lunita22" },
];

const ids = (view: Partial<ConsoleView>) => visibleLines(LINES, { filter: "all", search: "", showRcon: false, ...view }).map(({ id }) => id);

test("de entrada se ve todo menos lo de RCON, que se muestra con el interruptor", () => {
  assert.deepEqual(ids({}), [1, 2, 3, 5, 6, 7, 8]);
  assert.deepEqual(ids({ showRcon: true }), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("cada filtro deja solo su tipo de línea", () => {
  assert.deepEqual(ids({ filter: "chat" }), [3, 7]);
  assert.deepEqual(ids({ filter: "players" }), [2, 8]);
  assert.deepEqual(ids({ filter: "warnings" }), [5]);
  // RCON no es chat ni aviso: el interruptor no lo mete en otros filtros.
  assert.deepEqual(ids({ filter: "chat", showRcon: true }), [3, 7]);
});

test("la búsqueda no distingue mayúsculas ni tildes, y encuentra también quién escribió", () => {
  assert.deepEqual(ids({ search: "DIAMANTES" }), [3]);
  assert.deepEqual(ids({ search: "encontre" }), [3]);
  assert.deepEqual(ids({ search: "lunita22" }), [6, 7, 8]);
  assert.deepEqual(ids({ search: "<Lunita22>" }), [7]);
  assert.deepEqual(ids({ search: "  " }), [1, 2, 3, 5, 6, 7, 8]);
});

test("el filtro y la búsqueda se combinan", () => {
  assert.deepEqual(ids({ filter: "chat", search: "lunita" }), [7]);
  assert.deepEqual(ids({ filter: "players", search: "mate" }), [2]);
  assert.deepEqual(ids({ search: "list" }), []);
  assert.deepEqual(ids({ search: "list", showRcon: true }), [4]);
  assert.deepEqual(ids({ filter: "warnings", search: "diamantes" }), []);
});

test("si no se ve ninguna línea, dice exactamente por qué", () => {
  const empty = (lines: ConsoleLine[], view: Partial<ConsoleView>) => emptyMessage(lines, { filter: "all", search: "", showRcon: false, ...view });
  const rconOnly = LINES.filter(({ kind }) => kind === "rcon");
  assert.equal(empty([], {}), "Todavía no hay líneas.");
  assert.equal(empty(LINES, { search: "xyzzy" }), "Ninguna línea cargada coincide con la búsqueda.");
  // Lo buscado está, pero lo tapa el filtro o el interruptor de RCON.
  assert.equal(empty(LINES, { filter: "warnings", search: "diamantes" }), "Hay líneas que coinciden, pero este filtro las oculta.");
  assert.equal(empty(LINES, { search: "list" }), "Solo coinciden líneas de RCON, que se ven en Todo con el interruptor prendido.");
  assert.equal(empty(LINES, { filter: "chat", search: "list", showRcon: true }), "Solo coinciden líneas de RCON, que se ven en Todo con el interruptor prendido.");
  // Sin búsqueda pasa lo mismo con el filtro solo.
  assert.equal(empty(LINES.filter(({ kind }) => kind !== "warning"), { filter: "warnings" }), "No hay líneas de este tipo entre las cargadas.");
  assert.equal(empty(rconOnly, {}), "Solo hay líneas de RCON, que se ven en Todo con el interruptor prendido.");
  // El texto no repite lo buscado: así un lector de pantalla no lo vuelve a anunciar con cada tecla.
  assert.equal(empty(LINES, { search: "xyzz" }), empty(LINES, { search: "xyzzy" }));
});

test("dice por qué no se pueden mandar comandos, y solo con el server prendido se puede", () => {
  const status = (state: ServerState, readOnly = false) => ({ state, readOnly });
  assert.equal(whyNoCommands(status("running")), null);
  assert.equal(whyNoCommands(status("stopped")), "El server está apagado. Prendelo desde el Inicio para mandar comandos.");
  assert.equal(whyNoCommands(status("starting")), "El server todavía está prendiendo. Cuando termine, vas a poder mandar comandos.");
  assert.equal(whyNoCommands(status("stopping")), "El server está guardando el mundo: ahora no recibe comandos.");
  assert.equal(whyNoCommands(status("problem")), "El server tiene problemas y no está prendido: ahora no recibe comandos.");
  // Solo lectura gana: aunque esté prendido, desde acá no se cambia nada.
  for (const state of ["running", "stopped"] as const) {
    assert.equal(whyNoCommands(status(state, true)), "Solo lectura: desde acá podés mirar la consola, pero no mandar comandos.");
  }
  assert.equal(whyNoCommands(null), "Esperando al agente…");
});
