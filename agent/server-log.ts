import { canonicalAddress } from "./ip-bans.ts";
import type { ConsoleLine, ConsoleLineKind } from "./minecraft-server.ts";
import { nameKey, SEEN_NAME as NAME } from "./params.ts";
import { addConsoleLine } from "./recent.ts";

/** `[20:59:40] [Async Chat Thread - #0/INFO]: mensaje`. El hilo no puede tener `]`: así un mensaje no se hace pasar por otro prefijo. */
const PREFIX = /^\[(\d\d):(\d\d):(\d\d)\] \[([^\]]*)\/([A-Z]+)\]: (.*)$/;
const CHAT = /^(?:\[Not Secure\] )?<([^\s<>]{1,32})> (.*)$/;
const JOIN = new RegExp(`^(?:System chat: )?(${NAME}) joined the game$`);
const LEAVE = new RegExp(`^(?:System chat: )?(${NAME}) left the game$`);
/** Al entrar sale la IP, con el puerto y, si es IPv6, a veces entre corchetes: `Fulano[/203.0.113.7:50312] logged in with…`. */
const LOGIN = new RegExp(String.raw`^(${NAME})\[/\[?([^\[\]]+)\]?:\d+\] logged in with entity id `);
const COMMAND = new RegExp(`^(${NAME}) issued server command: `);
const RCON_COMMAND = /^(?:\[[^\]]+\] )?Rcon issued server command: /;
const WARNING_LEVELS = new Set(["WARN", "ERROR", "FATAL"]);
/** Lo primero que escribe el server al arrancar: los que estaban conectados ya no están. */
const STARTING = /^Starting minecraft server version /;
/** Lo que escribe el server cuando le piden `stop`: tal cual desde su consola, y con quién lo pidió desde el juego o por RCON. */
const STOPPING = new RegExp(String.raw`^(?:Stopping the server|\[(?:${NAME}|Rcon): Stopping the server\])$`);
/** Las líneas de un error que algunos plugins escriben con el prefijo en cada una. */
const TRACE = /^(?:\tat |\t\.\.\. \d+ more|Caused by: |Suppressed: )/;

/** Un jugador que apareció en el registro: si sigue conectado y desde cuándo, o desde cuándo no está. */
export interface LoggedPlayer {
  name: string;
  online: boolean;
  since: number;
}

/** Los comandos con los que los plugins de cuentas reciben una contraseña. Vale para cualquier server, no solo para uno. */
const SECRET_COMMANDS = new Set([
  "login", "log", "l", "register", "reg", "changepassword", "changepass", "changepw", "cp", "unregister", "unreg",
  "authme", "email", "passwd", "password", "pass", "totp", "2fa",
]);
/** El comando, con o sin el plugin adelante (`/authme:login`), y aunque esté mal escrito (`//login`, `/.login`). */
const ISSUED = /issued server command: [^\p{L}\d]*(?:[\w-]+:)?(\w+)/iu;
/** Un comando de cuentas que, por un error de tipeo, terminó en el chat con la contraseña (`./login clave`). */
const SECRET_IN_CHAT = /^[^\p{L}]*(?:login|l|register|reg|changepassword|changepass|unregister)\s+\S/iu;

/**
 * Donde empieza un comando mandado desde el panel: al principio, después de cada `run` de un `execute`, en lo que `sudo` le hace
 * escribir a otro, y en cualquier palabra con una barra adelante, como en `say ./login clave`.
 */
const COMMAND_STARTS = /(?<=^|\srun\s+|\be?sudo\s+(?:-\S+\s+)*\S+\s+|\s(?=\.?\/))[^\p{L}\d]*(\S+)/giu;

/** Cómo queda en la bitácora un comando mandado desde el panel: sin IPs, y si puede llevar una contraseña, solo cuál se usó. */
export function commandToNote(command: string): { command: string; secret?: true } {
  // Con el plugin adelante o mal escrito, el nombre es una de las partes: `/authme:login`, `login:`.
  const secret = [...command.matchAll(COMMAND_STARTS)].flatMap(([, start]) => start!.toLowerCase().split(/\W+/).reverse()).find((name) => SECRET_COMMANDS.has(name));
  return secret ? { command: secret, secret: true } : { command: hideAddresses(command) };
}

/** Una IPv4 o IPv6, con el puerto si lo tiene. Paper les pone una barra adelante, y a las IPv6 a veces corchetes. */
const HEX = "[0-9a-f]{1,4}";
const IPV4 = String.raw`(?<!\d|\d\.)\d{1,3}(?:\.\d{1,3}){3}(?!\d|\.\d)`;
/** Que no empiece en el medio de otra. Atrás de una palabra con dos puntos, como `IP:`, sí empieza. */
const NOT_INSIDE = "(?<![0-9a-f]|[0-9a-f:]:)";
const IPV6_FULL = `${NOT_INSIDE}(?:${HEX}:){7}${HEX}(?![0-9a-f])`;
const IPV6_SHORT = `${NOT_INSIDE}(?:${HEX}(?::${HEX})*)?::(?:${HEX}(?::${HEX})*)?(?![0-9a-f])`;
/** Una IPv4 escrita como IPv6: `::ffff:203.0.113.8`. */
const IPV6_WITH_IPV4 = `${NOT_INSIDE}(?:${HEX}(?::${HEX})*)?::(?:${HEX}:)*${IPV4}`;
const IPV6 = `${IPV6_WITH_IPV4}|${IPV6_FULL}|${IPV6_SHORT}`;
const ADDRESS = new RegExp(String.raw`/?(?:\[(?:${IPV6})\]|${IPV6_WITH_IPV4}|${IPV4}|${IPV6_FULL}|${IPV6_SHORT})(?::\d{1,5}(?!\d))?`, "gi");
/** Lo que queda en lugar de una IP. */
export const HIDDEN_ADDRESS = "(IP oculta)";
/** Cambia cada IP por un aviso: las IPs no salen del agente. */
export const hideAddresses = (text: string) => text.replace(ADDRESS, HIDDEN_ADDRESS);
/** Al entrar, Paper muestra la IP pegada al nombre: `Fulano[/203.0.113.7:50312] logged in`. Ahí se saca entera. */
const LOGIN_ADDRESS = new RegExp(String.raw`^(${NAME})\[${RegExp.escape(HIDDEN_ADDRESS)}\]( logged in )`);

/** Quién escribió una línea: el hilo y el nivel. */
interface Source {
  thread: string;
  level: string;
}

/** Una entrada del registro: la línea con el prefijo y las que la continúan. */
interface Entry extends Source {
  time: [number, number, number];
  message: string;
  more: string[];
}

const SECRET = Symbol("una línea que puede traer una contraseña");
/** Cuántos de los que se fueron se recuerdan: en un server abierto, cualquiera puede entrar con miles de nombres inventados. */
const MAX_GONE = 500;
/** Un error enorme no puede ocupar la memoria del agente. */
const MAX_TEXT = 10_000;

/** Lee el registro de un server Paper y arma las líneas de la consola. No toca archivos: le pasan las líneas. */
export class ServerLog {
  readonly #onLine: (line: ConsoleLine) => void;
  #history: ConsoleLine[] = [];
  #nextId = 1;
  /** La última línea, que espera a ver si las siguientes son parte de ella. SECRET si se descartó: lo que sigue se descarta con ella. */
  #pending: ConsoleLine | typeof SECRET | null = null;
  /** Quién escribió la última entrada, por si las siguientes la continúan. */
  #lastSource: Source | null = null;
  #players = new Map<string, LoggedPlayer>();
  /** La IP desde la que entró cada uno la última vez, por su nombre. No sale del agente. */
  readonly #addresses = new Map<string, string>();
  #stopAskedAt: number | null = null;

  constructor(onLine: (line: ConsoleLine) => void) {
    this.#onLine = onLine;
  }

  /** Las líneas que se leyeron juntas, y cuándo se escribió el archivo. Sin líneas, cierra la que quedó esperando. */
  add(lines: string[], writtenAt: number) {
    if (lines.length === 0) return this.#flush();
    // Un error de varias líneas viene sin prefijo en las que siguen, o con el mismo prefijo y la forma de un error.
    const entries: Entry[] = [];
    for (const raw of lines) {
      const entry = parseEntry(raw);
      const last = entries.at(-1);
      if (entry && !continues(entry, last ?? this.#lastSource)) entries.push(entry);
      else if (last) last.more.push(entry?.message ?? raw);
      else this.#continuePending(entry?.message ?? raw, writtenAt);
    }
    const dates = datesOf(entries, writtenAt);
    entries.forEach((entry, i) => {
      this.#flush();
      this.#lastSource = entry;
      if (mayHaveSecret(entry)) return void (this.#pending = SECRET);
      const line = toLine(entry, dates[i]!, this.#nextId++);
      this.#learnFrom(line, entry);
      this.#pending = line;
    });
  }

  /** Cuándo le pidieron `stop` por última vez, desde que arrancó. */
  get stopAskedAt(): number | null {
    return this.#stopAskedAt;
  }

  /** Los que aparecieron en el registro, por lo último que hizo cada uno. De los que se fueron, solo los últimos. */
  players(): LoggedPlayer[] {
    return [...this.#players.values()].map((player) => ({ ...player }));
  }

  /** Desde qué IP entró la última vez, si se vio. Es solo para compararla: no sale del agente. */
  addressOf(name: string): string | undefined {
    return this.#addresses.get(nameKey(name));
  }

  /** Deja conectados solo a los `count` que entraron último. */
  keepLatest(count: number, at: number) {
    const online = [...this.#players.values()].filter((player) => player.online).sort((a, b) => b.since - a.since);
    for (const player of online.slice(count)) leave(player, at);
  }

  /** Lo que una línea dice del server, además de lo que muestra: quién entró o salió y desde dónde, si arrancó o si le pidieron `stop`. */
  #learnFrom({ kind, player, at }: ConsoleLine, { thread, message }: Entry) {
    if (thread === "Server thread" && STARTING.test(message)) {
      for (const other of this.#players.values()) if (other.online) leave(other, at);
      this.#stopAskedAt = null;
    }
    if (thread === "Server thread" && STOPPING.test(message)) this.#stopAskedAt = at;
    const login = thread === "Server thread" ? LOGIN.exec(message) : null;
    const address = login && canonicalAddress(login[2]!);
    if (address) this.#addresses.set(nameKey(login[1]!), address);
    if (player && (kind === "join" || kind === "leave")) {
      this.#players.delete(player);
      this.#players.set(player, { name: player, online: kind === "join", since: at });
      this.#forgetGone();
    }
  }

  /** El mapa está ordenado por lo último que hizo cada uno: se van primero los que se fueron hace más. */
  #forgetGone() {
    const gone = [...this.#players.values()].filter(({ online }) => !online);
    for (const { name } of gone.slice(0, -MAX_GONE)) {
      this.#players.delete(name);
      this.#addresses.delete(nameKey(name));
    }
  }

  history(): ConsoleLine[] {
    return [...this.#history];
  }

  #continuePending(raw: string, writtenAt: number) {
    if (this.#pending === SECRET) return;
    if (this.#pending) this.#pending.text = joinLines(this.#pending.text, clean(raw));
    else this.#pending = { id: this.#nextId++, at: writtenAt, kind: "info", text: clean(raw) };
  }

  #flush() {
    const line = this.#pending;
    this.#pending = null;
    if (!line || line === SECRET) return;
    this.#history = addConsoleLine(this.#history, line);
    this.#onLine(line);
  }
}

function leave(player: LoggedPlayer, at: number) {
  Object.assign(player, { online: false, since: Math.max(player.since, at) });
}

function continues(entry: Entry, previous: Source | null): boolean {
  return previous !== null && TRACE.test(entry.message) && entry.thread === previous.thread && entry.level === previous.level;
}

function parseEntry(raw: string): Entry | null {
  const match = PREFIX.exec(raw);
  if (!match) return null;
  const [, h, m, s, thread, level, message] = match;
  return { time: [Number(h), Number(m), Number(s)], thread: thread!, level: level!, message: message!, more: [] };
}

/**
 * El registro trae solo la hora. La última línea es de antes de que se escribiera el archivo,
 * y cada una es de antes que la siguiente: si la hora sube al ir para atrás, es del día anterior.
 */
function datesOf(entries: Entry[], writtenAt: number): number[] {
  const dates: number[] = [];
  let limit = writtenAt + 1000;
  for (let i = entries.length - 1; i >= 0; i--) {
    const [h, m, s] = entries[i]!.time;
    const date = new Date(limit);
    date.setHours(h, m, s, 0);
    if (date.getTime() > limit) date.setDate(date.getDate() - 1);
    limit = dates[i] = date.getTime();
  }
  return dates;
}

function toLine(entry: Entry, at: number, id: number): ConsoleLine {
  const [kind, text, player] = classify(entry);
  return { id, at, kind, text: entry.more.reduce((all, raw) => joinLines(all, clean(raw)), clean(text)), ...(player && { player }) };
}

function joinLines(text: string, next: string): string {
  if (text.length >= MAX_TEXT) return text;
  const joined = `${text}\n${next}`;
  return joined.length > MAX_TEXT ? `${joined.slice(0, MAX_TEXT)}…` : joined;
}

/** Si puede traer una contraseña no sale del agente, ni siquiera tapada. */
function mayHaveSecret(entry: Entry): boolean {
  const command = ISSUED.exec(entry.message)?.[1];
  if (command && SECRET_COMMANDS.has(command.toLowerCase())) return true;
  return SECRET_IN_CHAT.test(chatOf(entry)?.text ?? "");
}

/** Lo que escriben los jugadores sale de un hilo propio: el texto no puede hacerse pasar por otra cosa. */
function chatOf({ thread, message }: Entry): { player: string; text: string } | null {
  const chat = thread.startsWith("Async Chat Thread") ? CHAT.exec(message) : null;
  return chat && { player: chat[1]!, text: chat[2]! };
}

/** Sin IPs, sin colores de terminal y sin caracteres de control, salvo la tabulación de los errores. */
function clean(text: string): string {
  const plain = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\p{Cc}--\t]/gv, "");
  return hideAddresses(plain).replace(LOGIN_ADDRESS, "$1$2");
}

function classify(entry: Entry): [ConsoleLineKind, string, string?] {
  const { thread, level, message } = entry;
  const chat = chatOf(entry);
  if (chat) return ["chat", chat.text, chat.player];
  if (thread.startsWith("Async Chat Thread")) return ["info", message];
  if (thread.startsWith("RCON ") || RCON_COMMAND.test(message)) return ["rcon", message];
  if (thread === "Server thread") {
    for (const [kind, pattern] of [["join", JOIN], ["leave", LEAVE], ["command", COMMAND]] as const) {
      const found = pattern.exec(message);
      if (found) return [kind, kind === "command" ? message : `${found[1]} ${kind === "join" ? "joined" : "left"} the game`, found[1]!];
    }
  }
  return [WARNING_LEVELS.has(level) ? "warning" : "info", message];
}
