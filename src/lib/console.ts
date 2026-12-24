import type { ConsoleLine, ConsoleLineKind, ServerState, ServerStatus } from "../../agent/minecraft-server.ts";

/** Qué se puede mostrar. "Todo" deja afuera lo de RCON, que tiene su propio interruptor. */
export const CONSOLE_FILTERS = {
  all: "Todo",
  chat: "Chat",
  players: "Entradas y salidas",
  warnings: "Avisos",
} as const;
export type ConsoleFilter = keyof typeof CONSOLE_FILTERS;

const FILTER_KINDS: Record<Exclude<ConsoleFilter, "all">, ConsoleLineKind[]> = {
  chat: ["chat"],
  players: ["join", "leave"],
  warnings: ["warning"],
};

export interface ConsoleView {
  filter: ConsoleFilter;
  search: string;
  showRcon: boolean;
}

/** Lo que se lee de una línea: el chat lleva adelante quién lo escribió, como en Minecraft. */
export function lineText({ kind, player, text }: ConsoleLine): string {
  return kind === "chat" && player ? `<${player}> ${text}` : text;
}

/** Para buscar sin que importen las mayúsculas ni las tildes. */
function comparable(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
}

/** Las líneas que se ven con un filtro y una búsqueda, en el mismo orden. */
export function visibleLines(lines: ConsoleLine[], { filter, search, showRcon }: ConsoleView): ConsoleLine[] {
  const wanted = comparable(search.trim());
  return lines.filter((line) => {
    const shown = filter === "all" ? line.kind !== "rcon" || showRcon : FILTER_KINDS[filter].includes(line.kind);
    return shown && (!wanted || comparable(lineText(line)).includes(wanted));
  });
}

/** Dónde se ven las de RCON. */
const WHERE_RCON = "que se ven en Todo con el interruptor prendido.";

/**
 * Por qué no se ve ninguna línea, dicho con exactitud: si lo buscado está pero lo tapa el filtro o el interruptor
 * de RCON, lo dice. No repite lo buscado, para que un lector de pantalla no lo vuelva a anunciar con cada tecla.
 */
export function emptyMessage(lines: ConsoleLine[], view: ConsoleView): string {
  const searching = view.search.trim() !== "";
  const anywhere = visibleLines(lines, { filter: "all", search: view.search, showRcon: true });
  if (anywhere.length === 0) return searching ? "Ninguna línea cargada coincide con la búsqueda." : "Todavía no hay líneas.";
  if (anywhere.some(({ kind }) => kind !== "rcon")) {
    return searching ? "Hay líneas que coinciden, pero este filtro las oculta." : "No hay líneas de este tipo entre las cargadas.";
  }
  return searching ? `Solo coinciden líneas de RCON, ${WHERE_RCON}` : `Solo hay líneas de RCON, ${WHERE_RCON}`;
}

/** Por qué el server no recibe comandos en cada estado. Prendido, sí. */
const NOT_RUNNING: Record<Exclude<ServerState, "running">, string> = {
  stopped: "El server está apagado. Prendelo desde el Inicio para mandar comandos.",
  starting: "El server todavía está prendiendo. Cuando termine, vas a poder mandar comandos.",
  stopping: "El server está guardando el mundo: ahora no recibe comandos.",
  problem: "El server tiene problemas y no está prendido: ahora no recibe comandos.",
};

/** Por qué no se pueden mandar comandos ahora, o null si se puede. Sin estado todavía, tampoco. */
export function whyNoCommands(status: Pick<ServerStatus, "state" | "readOnly"> | null): string | null {
  if (!status) return "Esperando al agente…";
  if (status.readOnly) return "Solo lectura: desde acá podés mirar la consola, pero no mandar comandos.";
  return status.state === "running" ? null : NOT_RUNNING[status.state];
}
