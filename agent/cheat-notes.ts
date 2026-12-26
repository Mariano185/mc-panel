import { type Amounts, CHEAT_COMMANDS, type CheatDetail } from "./minecraft-server.ts";
import { isSeenName } from "./params.ts";

/** Lo que anota el plugin en una línea: una trampa, que todavía no tiene número, o que arrancó. */
export type CheatNote = { uuid: string; at: number } & { cheat: ({ player: string } & CheatDetail) | null };

/** El plugin corta antes. */
const MAX_ARGS = 200;

const MODES = ["creative", "spectator", "survival", "adventure"] as const;

/** Lo más lejos que llega una fecha: guardar una que no existe rompería la pantalla. */
const LAST_TIME = 8.64e15;
const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= LAST_TIME;
const oneOf = <T extends string>(options: readonly T[], value: unknown) => options.find((option) => option === value);

/** Cuántos de cada cosa, o null si algo está mal. */
function amounts(value: unknown): Amounts | null {
  if (!isObject(value)) return null;
  const entries = Object.entries(value);
  return entries.every(([name, amount]) => /^[a-z0-9_]{1,64}$/.test(name) && Number.isSafeInteger(amount) && (amount as number) > 0) ? (value as Amounts) : null;
}
const isEmpty = (value: Amounts) => Object.keys(value).length === 0;

/** Lo que dice cada tipo de línea, o null si está mal. Queda solo lo que el panel conoce. */
const DETAILS: Record<string, (detail: Record<string, unknown>) => CheatDetail | null> = {
  mode: ({ mode: to, from: before, seconds, joined }) => {
    const [mode, from] = [oneOf(MODES, to), oneOf(MODES, before)];
    if (!mode) return null;
    if (before === undefined) return { kind: "mode", mode, ...(joined === true && { joined }) };
    return from && isTime(seconds) ? { kind: "mode", mode, from, seconds } : null;
  },
  take: ({ items: taken }) => {
    const items = amounts(taken);
    return items && !isEmpty(items) ? { kind: "take", items } : null;
  },
  blocks: (detail) => {
    const [placed, broken] = [amounts(detail.placed), amounts(detail.broken)];
    return placed && broken && !(isEmpty(placed) && isEmpty(broken)) ? { kind: "blocks", placed, broken } : null;
  },
  op: ({ given, to, console: fromConsole }) => {
    if (typeof given !== "boolean") return null;
    if (to !== undefined) return isSeenName(to) && fromConsole === undefined ? { kind: "op", given, to } : null;
    if (fromConsole !== undefined && fromConsole !== true) return null;
    return { kind: "op", given, ...(fromConsole && { console: true }) };
  },
  command: ({ command: name, args, execute }) => {
    const command = oneOf(CHEAT_COMMANDS, name);
    if (!command || typeof args !== "string" || args.length > MAX_ARGS || (execute !== undefined && execute !== true)) return null;
    // Sin lo que no se ve: podría dar vuelta el renglón o esconder algo.
    return { kind: "command", command, args: args.replace(/\p{C}/gu, ""), ...(execute && { execute }) };
  },
};

/** Entiende una línea del archivo del plugin, o null si está dañada o es de un tipo que no conoce. */
export function parseCheatNote(line: string): CheatNote | null {
  const note = parseObject(line);
  if (!note) return null;
  const { id, at, type, player, detail } = note;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) || !isTime(at)) return null;
  if (type === "started") return { uuid: id, at, cheat: null };
  if (!isSeenName(player) || typeof type !== "string" || !Object.hasOwn(DETAILS, type) || !isObject(detail)) return null;
  const known = DETAILS[type]!(detail);
  return known && { uuid: id, at, cheat: { player, ...known } };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}
