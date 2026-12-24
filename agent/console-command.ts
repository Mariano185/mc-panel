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

/**
 * Por qué un texto no se puede mandar como comando, o null si se puede. Los espacios de las puntas no cuentan,
 * así que una línea copiada con su salto al final sirve. Lo usa también el navegador, para avisar sin esperar al agente.
 */
export function commandProblem(text: string): string | null {
  const command = text.trim();
  if (command === "") return "Escribí un comando.";
  if (hasLineBreaks(command)) return "El comando tiene varias líneas. Va uno por vez, en una sola línea.";
  if (CONTROL.test(command)) return "El comando tiene caracteres de control, como un tabulador, que la consola no acepta.";
  if (command.length > COMMAND_MAX_LENGTH) {
    return `El comando es demasiado largo: puede tener hasta ${COMMAND_MAX_LENGTH} caracteres y tiene ${command.length}.`;
  }
  if (powerInsideExecute(command)) return "Para apagar o reiniciar, escribí stop o restart solos: así se avisa a los que juegan.";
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

/**
 * Si el comando apaga o reinicia el server, escrito como sea: con mayúsculas, con barra o con espacios.
 * Mandado tal cual, el server se apagaría sin avisar a los que juegan, y el servicio lo volvería a prender.
 */
export function powerCommand(command: string): PowerCommand | null {
  return powerName(words(command)[0]);
}

function words(command: string): string[] {
  return command.trim().toLowerCase().replace(/^\/\s*/, "").split(/\s+/);
}

function powerName(word = ""): PowerCommand | null {
  const [namespace, name] = word.includes(":") ? word.split(":", 2) : [null, word];
  if (namespace !== null && !SERVER_NAMESPACES.has(namespace)) return null;
  const bare = name!.replace(/^\//, "");
  return bare === "stop" || bare === "restart" ? bare : null;
}

/** `execute … run stop` apaga igual, pero puede depender de una condición: no se puede pasar por Apagar. */
function powerInsideExecute(command: string): boolean {
  const [name, ...rest] = words(command);
  if (name !== "execute" && name !== "minecraft:execute") return false;
  return rest.some((word, i) => word === "run" && powerName(rest[i + 1]) !== null);
}
