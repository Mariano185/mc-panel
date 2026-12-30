import { ActionError } from "./action-error.ts";
import type { Check } from "./params.ts";

/** Lo más largo que puede ser un comando: lo mismo que acepta Minecraft cuando lo escribe un jugador. */
export const COMMAND_MAX_LENGTH = 256;

/** Los comandos que apagan el server. */
export type PowerCommand = "stop" | "restart";

/** `minecraft:stop` es el mismo stop. Con el nombre de un plugin adelante puede ser otra cosa. */
const SERVER_NAMESPACES = new Set(["minecraft", "bukkit", "spigot", "paper"]);

const LINE_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/;
const CONTROL = /\p{Cc}/u;
/** Los que cambian la dirección del texto, que pueden hacer que se lea otra cosa, y los pedazos sueltos de un carácter. */
const INVISIBLE_OR_BROKEN = /[\u202A-\u202E\u2066-\u2069]|\p{Cs}/u;

/**
 * Por qué un texto no se puede mandar como comando, o null si se puede. Los espacios de las puntas no cuentan,
 * así que una línea copiada con su salto al final sirve. Lo usa también el navegador, para avisar sin esperar al agente.
 */
export function commandProblem(text: string): string | null {
  const command = text.trim();
  if (command === "") return "Escribí un comando.";
  if (hasLineBreaks(command)) return "El comando tiene varias líneas. Va uno por vez, en una sola línea.";
  const characters = badCharacters(command, "comando");
  if (characters) return characters;
  if (command.length > COMMAND_MAX_LENGTH) {
    return `El comando es demasiado largo: puede tener hasta ${COMMAND_MAX_LENGTH} caracteres y tiene ${command.length}.`;
  }
  if (powerInside(command)) return "Para apagar o reiniciar, escribí stop o restart solos: así se avisa a los que juegan.";
  return null;
}

/** Si un texto tiene caracteres que la consola no acepta, por qué. `what` es lo que se está mandando: "comando" o "motivo". */
function badCharacters(text: string, what: string): string | null {
  if (CONTROL.test(text)) return `El ${what} tiene caracteres de control, como un tabulador, que la consola no acepta.`;
  if (INVISIBLE_OR_BROKEN.test(text)) return `El ${what} tiene caracteres invisibles o rotos que la consola no acepta.`;
  return null;
}

/** Un selector, como @a. En un motivo, el juego lo cambia por los nombres de los jugadores que abarca. */
const SELECTOR = /@[a-z]/;

/** Lo más largo que puede ser el motivo para echar o banear. Con el comando, el nombre y la IP, entra holgado en una línea. */
export const REASON_MAX_LENGTH = 100;

/**
 * Por qué no se puede mandar el motivo para echar o banear, o null si se puede. Es opcional: en blanco vale.
 * Lo usa también el navegador, para avisar sin esperar al agente.
 */
export function reasonProblem(text: string): string | null {
  const reason = text.trim();
  if (hasLineBreaks(reason)) return "El motivo tiene varias líneas, y va en una sola.";
  const characters = badCharacters(reason, "motivo");
  if (characters) return characters;
  if (SELECTOR.test(reason)) return "El motivo no puede tener una arroba pegada a una letra, como @a: el juego la cambia por nombres de jugadores.";
  if (reason.length > REASON_MAX_LENGTH) return `El motivo es demasiado largo: puede tener hasta ${REASON_MAX_LENGTH} caracteres y tiene ${reason.length}.`;
  return null;
}

/** El motivo para echar o banear, que ve el jugador: una sola línea, sin las puntas en blanco. En blanco es como no ponerlo. */
export const reason: Check<string | undefined> = (value) => {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new ActionError("invalid_params", "El motivo tiene que ser texto.");
  const problem = reasonProblem(value);
  if (problem) throw new ActionError("invalid_params", problem);
  return value.trim() || undefined;
};

/** Si tiene más de una línea. Un salto en las puntas no cuenta. */
export function hasLineBreaks(text: string): boolean {
  return LINE_BREAK.test(text.trim());
}

/** Un comando para la consola de Minecraft: una sola línea, sin las puntas en blanco. */
export const consoleCommand: Check<string> = (value) => {
  if (typeof value !== "string") throw new ActionError("invalid_params", "El comando tiene que ser texto.");
  const problem = commandProblem(value);
  if (problem) throw new ActionError("invalid_params", problem);
  return value.trim();
};

/** Un comando separado en su nombre y lo demás. */
export interface ParsedCommand {
  /** Sin barra, en minúsculas y sin el prefijo del server: `/Minecraft:LIST` es `list`. Con el de un plugin queda entero. */
  name: string;
  /** Lo que sigue al nombre, tal como se escribió. */
  rest: string;
}

/** El único lugar donde se lee el nombre de un comando: lo usan el agente y el server simulado. */
export function parseCommand(command: string): ParsedCommand {
  const [, word = "", rest = ""] = /^\/?\s*(\S*)\s*(.*)$/s.exec(command.trim())!;
  const lower = word.toLowerCase();
  const colon = lower.indexOf(":");
  return { name: colon !== -1 && SERVER_NAMESPACES.has(lower.slice(0, colon)) ? lower.slice(colon + 1) : lower, rest };
}

/**
 * Si el comando apaga o reinicia el server, escrito como sea: con mayúsculas, con barra o con espacios.
 * Mandado tal cual, el server se apagaría sin avisar a los que juegan, y el servicio lo volvería a prender.
 */
export function powerCommand(command: string): PowerCommand | null {
  const { name } = parseCommand(command);
  return name === "stop" || name === "restart" ? name : null;
}

/**
 * `execute … run stop` y `return run stop` apagan igual, pero pueden depender de una condición: no se pueden pasar por Apagar.
 * De paso se rechaza `execute … run say run stop`, que no apaga nada: es preferible a dejar pasar uno que sí.
 */
const powerInside = (command: string): boolean => commandsInside(command).some((inner) => powerCommand(inner) !== null);

/** Siguen a cada `run`, porque un objetivo o un jugador también se puede llamar como un comando. */
const AFTER_RUN = /(?<=^|\s)run\s+(?=(\S.*))/gis;
/** `sudo`, de algunos plugins, le hace escribir un comando a otro: primero va a quién. */
const AFTER_PLAYER = /^(?:-\S+\s+)*\S+\s+(.+)/gs;
const INNER_COMMANDS = new Map([["execute", AFTER_RUN], ["return", AFTER_RUN], ["sudo", AFTER_PLAYER], ["esudo", AFTER_PLAYER]]);

/** Los comandos que manda otro comando, y los que mandan esos. */
function commandsInside(command: string): string[] {
  const found = new Set([command]);
  // A un conjunto se le puede sumar mientras se lo recorre.
  for (const outer of found) {
    const { name, rest } = parseCommand(outer);
    const start = INNER_COMMANDS.get(withoutPlugin(name));
    if (start) for (const [, inner] of rest.matchAll(start)) found.add(inner!);
  }
  found.delete(command);
  return [...found];
}

const withoutPlugin = (name: string) => name.split(":").at(-1)!;

/** Los que banean una IP: el de Minecraft y los parecidos de otros plugins. No los que sacan el ban. */
const BANS_IP = /^(?!un)(?=.*ban)(?=.*ip)/;

/** A quién banea por IP un comando, escrito como sea: una IP o un nombre. */
export function ipBanTargets(command: string): string[] {
  const bans = [command, ...commandsInside(command)].map(parseCommand).filter(({ name }) => BANS_IP.test(withoutPlugin(name)));
  return bans.flatMap(({ rest }) => rest.match(/^\S+/) ?? []);
}
