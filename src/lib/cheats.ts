import { matchesCheat } from "../../agent/cheat-page.ts";
import { isCheatMode, MODE_NAMES } from "../../agent/game-modes.ts";
import type { Cheat, CheatFilter, ConsoleCheat, UsedCommand } from "../../agent/minecraft-server.ts";
import { describeOp } from "../../agent/op-text.ts";
import { isSeenName, sameName } from "../../agent/params.ts";
import { formatDuration } from "./format.ts";
import { fitsInList, isKnownItem, listItems } from "./items.ts";
import type { Log, LogEntry } from "./logs.ts";
import { sendAction } from "./send-action.ts";

/** Lo que hizo, para poner después de su nombre, y los detalles si no entran. */
function describe(cheat: Cheat): Pick<LogEntry, "text" | "detail"> {
  switch (cheat.kind) {
    case "mode":
      return { text: describeMode(cheat) };
    case "blocks":
      return describeBlocks(cheat);
    case "command":
      return { text: cheat.player === undefined ? describeConsole(cheat) : describeCommand(cheat, cheat.player) };
    case "op":
      return { text: describeOp(cheat.player, cheat) };
    case "take":
      return { text: `sacó ${listItems(cheat.items)} del creativo`, ...(!fitsInList(cheat.items) && { detail: `${listItems(cheat.items, Infinity)}.` }) };
  }
}

function describeBlocks({ placed, broken }: Extract<Cheat, { kind: "blocks" }>): Pick<LogEntry, "text" | "detail"> {
  const done = [{ verb: "rompió", blocks: broken }, { verb: "puso", blocks: placed }].filter(({ blocks }) => Object.keys(blocks).length > 0);
  const totals = done.map(({ verb, blocks }, i) => {
    const total = Object.values(blocks).reduce((sum, amount) => sum + amount, 0);
    return `${verb} ${total}${i > 0 ? "" : total === 1 ? " bloque" : " bloques"}`;
  });
  const detail = done.map(({ verb, blocks }) => `${verb[0]!.toUpperCase()}${verb.slice(1)} ${listItems(blocks, Infinity)}.`);
  return { text: `${totals.join(" y ")} en creativo`, detail: detail.join(" ") };
}

function describeMode(cheat: Extract<Cheat, { kind: "mode" }>): string {
  const mode = MODE_NAMES[cheat.mode];
  const how = !cheat.console ? "" : cheat.by ? ` por la cuenta ${cheat.by}, desde el panel` : " desde la consola";
  if ("joined" in cheat) return `entró en ${mode}`;
  const verb = !isCheatMode(cheat.mode) ? "volvió a" : cheat.console ? "quedó en" : "se pasó a";
  if (!("from" in cheat)) return `${verb} ${mode}${how}`;
  return `${verb} ${mode}${how}, después de ${formatDuration(cheat.seconds * 1000)} en ${MODE_NAMES[cheat.from]}`;
}

/** Sin un jugador adelante: una cuenta del panel no lo es, aunque se llame igual que uno. */
const describeConsole = ({ by, typed, ...used }: ConsoleCheat) => {
  const done = used.execute ? `/${typed}` : describeUse(used);
  return by ? `La cuenta ${by} usó ${done}, desde el panel` : `Desde la consola usaron ${done}`;
};

function describeCommand(used: UsedCommand, player: string): string {
  const { command, args, execute } = used;
  // Adentro de /execute, @s puede ser otro.
  if (execute) return `usó /${command}${args && ` ${args}`}, con /execute`;
  if (args === "" && command === "fly") return "usó /fly para volar";
  if (args === "" && command === "god") return "usó /god para ser invulnerable";
  return `usó ${describeUse(used, player)}`;
}

/** Qué comando es y para qué, si se entiende seguro. Si no, va como está escrito. `player` es quien lo usó. */
function describeUse({ command, args }: UsedCommand, player?: string): string {
  const typed = `/${command}${args && ` ${args}`}`;
  const [, target, item, amount = "1"] = (command === "give" && /^(\S+) (?:minecraft:)?([a-z0-9_]+)(?: ([1-9]\d{0,8}))?$/.exec(args)) || [];
  // Uno que no se conoce puede estar mal escrito, y entonces el juego no le dio nada.
  if (!target || !item || !isKnownItem(item)) return typed;
  const given = listItems({ [item]: Number(amount) });
  if (player && (target === "@s" || sameName(target, player))) return `/give para darse ${given}`;
  return isSeenName(target) ? `/give para darle ${given} a ${target}` : typed;
}

/** El historial de tramposos en palabras, con lo más nuevo primero. */
export const describeCheats = (cheats: Cheat[]): LogEntry[] => cheats.map((cheat) => ({ id: cheat.id, at: cheat.at, player: cheat.player, ...describe(cheat) })).reverse();

export const CHEAT_LOG: Log<Cheat, CheatFilter> = {
  name: "el historial de tramposos",
  kinds: { mode: { word: "modo", label: "Modo de juego" }, take: { word: "saco", label: "Lo que sacaron" }, blocks: { word: "bloques", label: "Bloques" }, commands: { word: "comandos", label: "Op y comandos" } },
  page: (query) => sendAction("cheats.page", query),
  players: () => sendAction("cheats.players", {}),
  matches: matchesCheat,
  describe: describeCheats,
  empty: "No hay ninguna trampa anotada.",
  end: "No hay nada más atrás. El historial no se borra.",
};
