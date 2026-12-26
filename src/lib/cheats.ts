import { matchesCheat } from "../../agent/cheat-page.ts";
import { isCheatMode, MODE_NAMES } from "../../agent/game-modes.ts";
import type { Cheat, CheatQuery } from "../../agent/minecraft-server.ts";
import { formatDuration } from "./format.ts";
import type { Log, LogEntry } from "./logs.ts";
import { sendAction } from "./send-action.ts";

/** Lo que hizo, para poner después de su nombre. */
function describe(cheat: Cheat): string {
  const mode = MODE_NAMES[cheat.mode];
  if (!("from" in cheat)) return cheat.joined ? `entró en ${mode}` : `se pasó a ${mode}`;
  const verb = isCheatMode(cheat.mode) ? "se pasó" : "volvió";
  return `${verb} a ${mode}, después de ${formatDuration(cheat.seconds * 1000)} en ${MODE_NAMES[cheat.from]}`;
}

/** El historial de tramposos en palabras, con lo más nuevo primero. */
export const describeCheats = (cheats: Cheat[]): LogEntry[] => cheats.map((cheat) => ({ id: cheat.id, at: cheat.at, player: cheat.player, text: describe(cheat) })).reverse();

export const CHEAT_LOG: Log<Cheat, NonNullable<CheatQuery["kind"]>> = {
  name: "el historial de tramposos",
  kinds: { mode: { word: "modo", label: "Modo de juego" } },
  page: (query) => sendAction("cheats.page", query),
  players: () => sendAction("cheats.players", {}),
  matches: matchesCheat,
  describe: describeCheats,
  empty: "No hay ninguna trampa anotada.",
  end: "No hay nada más atrás. El historial no se borra.",
};
