import { matchesCheat } from "../../agent/cheat-page.ts";
import { isCheatMode, MODE_NAMES } from "../../agent/game-modes.ts";
import type { Cheat, CheatKind } from "../../agent/minecraft-server.ts";
import { isSeenName, sameName } from "../../agent/params.ts";
import { formatDuration } from "./format.ts";
import { fitsInList, listItems } from "./items.ts";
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
      return { text: describeCommand(cheat) };
    case "op":
      return { text: describeOp(cheat) };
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
  if (!("from" in cheat)) return cheat.joined ? `entró en ${mode}` : `se pasó a ${mode}`;
  const verb = isCheatMode(cheat.mode) ? "se pasó" : "volvió";
  return `${verb} a ${mode}, después de ${formatDuration(cheat.seconds * 1000)} en ${MODE_NAMES[cheat.from]}`;
}

/** Lo que no se entiende seguro va como lo escribió. */
function describeCommand({ player, command, args, execute }: Extract<Cheat, { kind: "command" }>): string {
  const typed = `usó /${command}${args && ` ${args}`}`;
  // Adentro de /execute, @s puede ser otro.
  if (execute) return `${typed}, con /execute`;
  if (args === "" && command === "fly") return `${typed} para volar`;
  if (args === "" && command === "god") return `${typed} para ser invulnerable`;
  const [, target, item, amount = "1"] = (command === "give" && /^(\S+) (?:minecraft:)?([a-z0-9_]+)(?: ([1-9]\d{0,8}))?$/.exec(args)) || [];
  if (!target || !item) return typed;
  const given = listItems({ [item]: Number(amount) });
  if (target === "@s" || sameName(target, player)) return `usó /give para darse ${given}`;
  return isSeenName(target) ? `usó /give para darle ${given} a ${target}` : typed;
}

function describeOp(cheat: Extract<Cheat, { kind: "op" }>): string {
  if ("to" in cheat) {
    if (sameName(cheat.player, cheat.to)) return cheat.given ? "se dio op" : "se sacó el op";
    return `${cheat.given ? "le dio op" : "le sacó el op"} a ${cheat.to}`;
  }
  if (cheat.console) return `${cheat.given ? "recibió op" : "perdió el op"} desde la consola`;
  return cheat.given ? "quedó como op" : "dejó de ser op";
}

/** El historial de tramposos en palabras, con lo más nuevo primero. */
export const describeCheats = (cheats: Cheat[]): LogEntry[] => cheats.map((cheat) => ({ id: cheat.id, at: cheat.at, player: cheat.player, ...describe(cheat) })).reverse();

export const CHEAT_LOG: Log<Cheat, CheatKind> = {
  name: "el historial de tramposos",
  kinds: { mode: { word: "modo", label: "Modo de juego" }, take: { word: "saco", label: "Lo que sacaron" }, blocks: { word: "bloques", label: "Bloques" }, commands: { word: "comandos", label: "Op y comandos" } },
  page: (query) => sendAction("cheats.page", query),
  players: () => sendAction("cheats.players", {}),
  matches: matchesCheat,
  describe: describeCheats,
  empty: "No hay ninguna trampa anotada.",
  end: "No hay nada más atrás. El historial no se borra.",
};
