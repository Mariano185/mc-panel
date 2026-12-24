import type { ConsoleLine, ConsoleLineKind } from "../../agent/minecraft-server.ts";

/** Qué se puede mostrar. "Todo" deja afuera lo de RCON, que tiene su propio interruptor. */
export const CONSOLE_FILTERS = {
  all: "Todo",
  chat: "Chat",
  players: "Entradas y salidas",
  warnings: "Avisos",
} as const;
export type ConsoleFilter = keyof typeof CONSOLE_FILTERS;

const KINDS: Record<Exclude<ConsoleFilter, "all">, ConsoleLineKind[]> = {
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
    const shown = filter === "all" ? line.kind !== "rcon" || showRcon : KINDS[filter].includes(line.kind);
    return shown && (!wanted || comparable(lineText(line)).includes(wanted));
  });
}
