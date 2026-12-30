import { type Amounts, CHEAT_COMMANDS, type CheatDetail, type FromConsole, type NotedCheat, type UsedCommand } from "./minecraft-server.ts";
import { isSeenName } from "./params.ts";

/** Un comando que llegó a la consola. `order` lo distingue de los otros, aunque digan lo mismo. */
export interface ConsoleOrder {
  order: string;
  typed: string;
}

/** Lo que anota el plugin en una línea. */
export interface CheatNote {
  uuid: string;
  at: number;
  /** Si arrancó. */
  started?: true;
  /** El comando de la consola que lo hizo. El que llega por RCON no se distingue de los otros. */
  from?: ConsoleOrder;
  /** La trampa, que todavía no tiene número. null si es otra cosa. */
  cheat: NotedCheat | null;
}

/** El plugin corta antes. */
const MAX_ARGS = 200;
const MAX_TYPED = 301;

const MODES = ["creative", "spectator", "survival", "adventure"] as const;

/** Lo más lejos que llega una fecha: guardar una que no existe rompería la pantalla. */
const LAST_TIME = 8.64e15;
const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= LAST_TIME;
const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/.test(value);
const oneOf = <T extends string>(options: readonly T[], value: unknown) => options.find((option) => option === value);

/** Cuántos de cada cosa, o null si algo está mal. */
function amounts(value: unknown): Amounts | null {
  if (!isObject(value)) return null;
  const entries = Object.entries(value);
  return entries.every(([name, amount]) => /^[a-z0-9_]{1,64}$/.test(name) && Number.isSafeInteger(amount) && (amount as number) > 0) ? (value as Amounts) : null;
}
const isEmpty = (value: Amounts) => Object.keys(value).length === 0;

/** Sin lo que no se ve: podría dar vuelta el renglón o esconder algo. */
export const visible = (text: string) => text.replace(/\p{C}/gu, "");

/** Lo que se dice de la consola, si fue desde ahí, o null si está mal. */
function fromConsole({ console: used, typed, order }: Record<string, unknown>): Partial<FromConsole> | null {
  if (used === undefined) return {};
  if (used !== true || (order !== undefined && !isId(order))) return null;
  if (typed === undefined) return { console: true };
  return typeof typed === "string" && typed.length <= MAX_TYPED ? { console: true, typed: visible(typed) } : null;
}

function consoleOrder(detail: Record<string, unknown>): ConsoleOrder | null {
  const known = fromConsole(detail);
  return known?.typed !== undefined && isId(detail.order) ? { order: detail.order, typed: known.typed } : null;
}

function usedCommand({ command: name, args, execute }: Record<string, unknown>): UsedCommand | null {
  const command = oneOf(CHEAT_COMMANDS, name);
  if (!command || typeof args !== "string" || args.length > MAX_ARGS || (execute !== undefined && execute !== true)) return null;
  return { command, args: visible(args), ...(execute && { execute }) };
}

/** Lo que dice cada tipo de línea, o null si está mal. Queda solo lo que el panel conoce. */
const DETAILS: Record<string, (detail: Record<string, unknown>) => CheatDetail | null> = {
  mode: ({ mode: to, from: before, seconds, joined, ...rest }) => {
    const [mode, from, by] = [oneOf(MODES, to), oneOf(MODES, before), fromConsole(rest)];
    if (!mode || !by) return null;
    if (before === undefined) return { kind: "mode", mode, ...(joined === true && { joined }), ...by };
    return from && isTime(seconds) ? { kind: "mode", mode, from, seconds, ...by } : null;
  },
  take: ({ items: taken }) => {
    const items = amounts(taken);
    return items && !isEmpty(items) ? { kind: "take", items } : null;
  },
  blocks: (detail) => {
    const [placed, broken] = [amounts(detail.placed), amounts(detail.broken)];
    return placed && broken && !(isEmpty(placed) && isEmpty(broken)) ? { kind: "blocks", placed, broken } : null;
  },
  op: ({ given, to, ...rest }) => {
    const by = fromConsole(rest);
    if (typeof given !== "boolean" || !by) return null;
    if (to !== undefined) return isSeenName(to) && !by.console ? { kind: "op", given, to } : null;
    return { kind: "op", given, ...by };
  },
  command: (detail) => {
    const used = usedCommand(detail);
    return used && detail.console === undefined ? { kind: "command", ...used } : null;
  },
};

/** Un comando que no usó un jugador, o null si está mal. */
function consoleCheat(detail: Record<string, unknown>): NotedCheat | null {
  const [used, by] = [usedCommand(detail), fromConsole(detail)];
  return used && by?.console && by.typed !== undefined ? { kind: "command", ...used, console: true, typed: by.typed } : null;
}

/** Entiende una línea del archivo del plugin, o null si está dañada o es de un tipo que no conoce. */
export function parseCheatNote(line: string): CheatNote | null {
  const note = parseObject(line);
  if (!note) return null;
  const { id, at, type, player, detail } = note;
  if (!isId(id) || !isTime(at)) return null;
  if (type === "started") return { uuid: id, at, started: true, cheat: null };
  const from = isObject(detail) ? consoleOrder(detail) : null;
  if (type === "console") return from && { uuid: id, at, from, cheat: null };
  if (typeof type !== "string" || !Object.hasOwn(DETAILS, type) || !isObject(detail)) return null;
  const cheat = player === undefined && type === "command" ? consoleCheat(detail) : playerCheat(player, DETAILS[type]!(detail));
  return cheat && { uuid: id, at, ...(from && { from }), cheat };
}

const playerCheat = (player: unknown, known: CheatDetail | null): NotedCheat | null => known && isSeenName(player) ? { player, ...known } : null;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}
