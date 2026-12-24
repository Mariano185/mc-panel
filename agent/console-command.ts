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
  if (CONTROL.test(command)) return "El comando tiene caracteres de control, como un tabulador, que la consola no acepta.";
  if (INVISIBLE_OR_BROKEN.test(command)) return "El comando tiene caracteres invisibles o rotos que la consola no acepta.";
  if (command.length > COMMAND_MAX_LENGTH) {
    return `El comando es demasiado largo: puede tener hasta ${COMMAND_MAX_LENGTH} caracteres y tiene ${command.length}.`;
  }
  if (powerInside(command)) return "Para apagar o reiniciar, escribí stop o restart solos: así se avisa a los que juegan.";
  return null;
}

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
 * Cuenta solo lo que sigue al primer `run`: en `execute as @a run say run stop`, lo que corre es `say`.
 */
function powerInside(command: string): boolean {
  const { name, rest } = parseCommand(command);
  if (name !== "execute" && name !== "return") return false;
  const inner = /(?:^|\s)run\s+(\S.*)$/is.exec(rest)?.[1];
  return inner !== undefined && (powerCommand(inner) !== null || powerInside(inner));
}
