import type { ConsoleLine, ConsoleLineKind } from "./minecraft-server.ts";
import { addConsoleLine } from "./recent.ts";

/** `[20:59:40] [Async Chat Thread - #0/INFO]: mensaje`. El hilo no puede tener `]`: así un mensaje no se hace pasar por otro prefijo. */
const PREFIX = /^\[(\d\d):(\d\d):(\d\d)\] \[([^\]]*)\/([A-Z]+)\]: (.*)$/;
const CHAT = /^(?:\[Not Secure\] )?<([^\s<>]{1,32})> (.*)$/;
/** Un nombre de Minecraft. Los de Bedrock pueden llevar un punto adelante. */
const NAME = String.raw`\.?[A-Za-z0-9_]{1,16}`;
const JOIN = new RegExp(`^(?:System chat: )?(${NAME}) joined the game$`);
const LEAVE = new RegExp(`^(?:System chat: )?(${NAME}) left the game$`);
const COMMAND = new RegExp(`^(${NAME}) issued server command: `);
const RCON_COMMAND = /^(?:\[[^\]]+\] )?Rcon issued server command: /;
const WARNING_LEVELS = new Set(["WARN", "ERROR", "FATAL"]);
/** Lo primero que escribe el server al arrancar: los que estaban conectados ya no están. */
const STARTING = /^Starting minecraft server version /;
/** Lo que escribe el server cuando alguien le pide `stop`, desde el juego, la consola o RCON. */
const STOPPING = "Stopping the server";

/** Un jugador que apareció en el registro: si sigue conectado y desde cuándo, o desde cuándo no está. */
export interface LoggedPlayer {
  name: string;
  online: boolean;
  since: number;
}

/** Los comandos con los que los plugins de cuentas reciben una contraseña. Vale para cualquier server, no solo para uno. */
const SECRET_COMMANDS = new Set([
  "login", "log", "l", "register", "reg", "changepassword", "changepass", "changepw", "cp", "unregister", "unreg",
  "authme", "email", "passwd", "password", "pass",
]);
/** El comando, con o sin el plugin adelante (`/authme:login`). */
const ISSUED = /issued server command: \/?(?:[\w-]+:)?(\w+)/i;
/** La primera palabra de un mensaje, aunque tenga signos adelante (`./login`). */
const FIRST_WORD = /^[^\p{L}]*(\p{L}+)/u;

/** Una IPv4 o IPv6, con el puerto si lo tiene. Paper les pone una barra adelante, y a las IPv6 a veces corchetes. */
const HEX = "[0-9a-f]{1,4}";
const IPV4 = String.raw`(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])`;
const IPV6_FULL = `(?<![0-9a-f:])(?:${HEX}:){7}${HEX}(?![0-9a-f])`;
const IPV6_SHORT = `(?<![0-9a-f:])(?:${HEX}(?::${HEX})*)?::(?:${HEX}(?::${HEX})*)?(?![0-9a-f])`;
const ADDRESS = new RegExp(String.raw`/?(?:\[(?:${IPV6_FULL}|${IPV6_SHORT})\]|${IPV4}|${IPV6_FULL}|${IPV6_SHORT})(?::\d{1,5}(?!\d))?`, "gi");
const HIDDEN_ADDRESS = "(IP oculta)";
/** Al entrar, Paper muestra la IP pegada al nombre: `Fulano[/203.0.113.7:50312] logged in`. Ahí se saca entera. */
const LOGIN_ADDRESS = new RegExp(String.raw`^(${NAME})\[\(IP oculta\)\]( logged in )`);

/** Una entrada del registro: la línea con el prefijo y las que la siguen sin él. */
interface Entry {
  time: [number, number, number];
  thread: string;
  level: string;
  message: string;
  more: string[];
}

const SECRET = Symbol("una línea que puede traer una contraseña");
/** Un error enorme no puede ocupar la memoria del agente. */
const MAX_TEXT = 10_000;

/** Lee el registro de un server Paper y arma las líneas de la consola. No toca archivos: le pasan las líneas. */
export class ServerLog {
  readonly #onLine: (line: ConsoleLine) => void;
  #history: ConsoleLine[] = [];
  #nextId = 1;
  /** La última línea, que espera a ver si las siguientes son parte de ella. SECRET si se descartó: lo que sigue se descarta con ella. */
  #pending: ConsoleLine | typeof SECRET | null = null;
  #players = new Map<string, LoggedPlayer>();
  #stopAskedAt: number | null = null;

  constructor(onLine: (line: ConsoleLine) => void = () => {}) {
    this.#onLine = onLine;
  }

  /** Las líneas que se leyeron juntas, y cuándo se escribió el archivo. Sin líneas, cierra la que quedó esperando. */
  add(lines: string[], writtenAt: number) {
    if (lines.length === 0) return this.#flush();
    // Las líneas sin prefijo son la continuación de la anterior, como los errores de varias líneas.
    const entries: Entry[] = [];
    for (const raw of lines) {
      const entry = parseEntry(raw);
      if (entry) entries.push(entry);
      else if (entries.length > 0) entries.at(-1)!.more.push(raw);
      else this.#continuePending(raw, writtenAt);
    }
    const dates = datesOf(entries, writtenAt);
    entries.forEach((entry, i) => {
      this.#flush();
      if (mayHaveSecret(entry)) return void (this.#pending = SECRET);
      const line = toLine(entry, dates[i]!, this.#nextId++);
      this.#follow(line, entry);
      this.#pending = line;
    });
  }

  /** Cuándo le pidieron `stop` por última vez, desde que arrancó. */
  get stopAskedAt(): number | null {
    return this.#stopAskedAt;
  }

  /** Todos los que aparecieron en el registro, en el orden en que llegaron por primera vez. */
  players(): LoggedPlayer[] {
    return [...this.#players.values()].map((player) => ({ ...player }));
  }

  /** Los da a todos por desconectados, por ejemplo si el server se cayó sin despedirlos. */
  leaveAll(at: number) {
    for (const player of this.#players.values()) if (player.online) Object.assign(player, { online: false, since: Math.max(player.since, at) });
  }

  /** Deja conectados solo a los `count` que entraron último. */
  keepLatest(count: number, at: number) {
    const online = [...this.#players.values()].filter((player) => player.online).sort((a, b) => b.since - a.since);
    for (const player of online.slice(count)) Object.assign(player, { online: false, since: Math.max(player.since, at) });
  }

  #follow({ kind, player, at }: ConsoleLine, { thread, message }: Entry) {
    if (thread === "Server thread" && STARTING.test(message)) {
      this.leaveAll(at);
      this.#stopAskedAt = null;
    }
    if (thread === "Server thread" && message === STOPPING) this.#stopAskedAt = at;
    if (player && (kind === "join" || kind === "leave")) {
      this.#players.delete(player);
      this.#players.set(player, { name: player, online: kind === "join", since: at });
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
function mayHaveSecret({ thread, message }: Entry): boolean {
  const command = ISSUED.exec(message)?.[1];
  if (command && SECRET_COMMANDS.has(command.toLowerCase())) return true;
  const chat = thread.startsWith("Async Chat Thread") && CHAT.exec(message);
  const word = chat && FIRST_WORD.exec(chat[2]!)?.[1];
  return !!word && SECRET_COMMANDS.has(word.toLowerCase());
}

/** Sin IPs, sin colores de terminal y sin caracteres de control, salvo la tabulación de los errores. */
function clean(text: string): string {
  return text
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/[\p{Cc}--\t]/gv, "")
    .replace(ADDRESS, HIDDEN_ADDRESS)
    .replace(LOGIN_ADDRESS, "$1$2");
}

/** Lo que escriben los jugadores sale de un hilo propio: el texto no puede hacerse pasar por otra cosa. */
function classify({ thread, level, message }: Entry): [ConsoleLineKind, string, string?] {
  if (thread.startsWith("Async Chat Thread")) {
    const chat = CHAT.exec(message);
    return chat ? ["chat", chat[2]!, chat[1]!] : ["info", message];
  }
  if (thread.startsWith("RCON ") || RCON_COMMAND.test(message)) return ["rcon", message];
  if (thread === "Server thread") {
    for (const [kind, pattern] of [["join", JOIN], ["leave", LEAVE], ["command", COMMAND]] as const) {
      const found = pattern.exec(message);
      if (found) return [kind, kind === "command" ? message : `${found[1]} ${kind === "join" ? "joined" : "left"} the game`, found[1]!];
    }
  }
  return [WARNING_LEVELS.has(level) ? "warning" : "info", message];
}
