import type { ConsoleLine, ConsoleLineKind } from "../../agent/minecraft-server.ts";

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
