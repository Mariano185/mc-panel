import type { Player, ServerState, ServerStatus, Whitelist } from "../../agent/minecraft-server.ts";
import { isPlayerName, PLAYER_NAME_MAX_LENGTH, sameName } from "../../agent/params.ts";

const list = new Intl.ListFormat("es");

/** Cómo figura un nombre en la lista. Las mayúsculas no cuentan. */
export const listedAs = (names: string[], name: string) => names.find((other) => sameName(other, name));

/**
 * Por qué no se puede agregar lo escrito, o null si se puede. Sirve cualquier nombre, aunque nunca haya jugado.
 * El navegador lo revisa antes de mandarlo; el agente, igual, vuelve a revisar el nombre.
 */
export function addProblem(text: string, names: string[]): string | null {
  const name = text.trim();
  if (name === "") return "Escribí un nombre.";
  if (name.length > PLAYER_NAME_MAX_LENGTH) {
    return `El nombre es demasiado largo: puede tener hasta ${PLAYER_NAME_MAX_LENGTH} caracteres y tiene ${name.length}.`;
  }
  if (!isPlayerName(name)) return "Un nombre solo lleva letras sin tilde, números y guiones bajos (_), sin espacios.";
  const listed = listedAs(names, name);
  return listed ? `${listed} ya está en la lista blanca.` : null;
}

/** Los que están jugando y no figuran en la lista. Si se prende, no se los echa: al salir, no pueden volver a entrar. */
export function outsiders(players: Player[], names: string[]): string[] {
  return players.filter(({ name, status }) => status === "online" && !listedAs(names, name)).map(({ name }) => name);
}

export function outsidersWarning(names: string[]): string | null {
  if (names.length === 0) return null;
  const who = list.format(names);
  return names.length === 1
    ? `${who} está jugando y no figura en la lista: no se lo echa, pero si sale no va a poder volver a entrar.`
    : `${who} están jugando y no figuran en la lista: no se los echa, pero si salen no van a poder volver a entrar.`;
}

/** Lo que dice la confirmación para prenderla: cuántos nombres tiene o, si está vacía, que no va a entrar nadie. */
export function enableSummary(names: string[]): string {
  if (names.length === 0) return "La lista está vacía: si la prendés, no va a poder entrar nadie.";
  return names.length === 1 ? "Tiene 1 nombre: solo ese jugador va a poder entrar." : `Tiene ${names.length} nombres: solo esos jugadores van a poder entrar.`;
}

/** Lo que le pasa a quien se saca de la lista. `player`: lo que se sabe de él, si alguna vez jugó. */
export function removeConsequence({ enabled, player }: { enabled: boolean; player: Player | undefined }): string {
  if (enabled) {
    return player?.status === "online"
      ? "Está jugando: no se lo echa, pero si sale no va a poder volver a entrar."
      : "No va a poder entrar mientras la lista blanca esté prendida.";
  }
  const unchanged = "Mientras la lista blanca esté apagada, esto no le cambia nada: igual no puede entrar";
  if (player?.status === "banned") return `${unchanged}, porque está baneado.`;
  if (player?.ipBan) return `${unchanged}, porque su IP está baneada.`;
  return "Mientras la lista blanca esté apagada, puede entrar igual.";
}

/** Si al sacar a alguien la lista prendida queda vacía, el aviso de que no va a poder entrar nadie. */
export function lastNameWarning({ enabled, names }: Whitelist): string | null {
  return enabled && names.length === 1 ? "Es el último nombre de la lista: si lo sacás, no va a poder entrar nadie." : null;
}

/** Si alguien que sale del server puede volver a entrar, según la lista blanca: si está apagada, no se sabe cómo está o figura en ella. */
export const mayReturn = (whitelist: Whitelist | null, name: string) => !whitelist?.enabled || listedAs(whitelist.names, name) !== undefined;

/** Por qué no se puede cambiar en cada estado del server. Prendido, sí. */
const NO_CHANGES: Record<Exclude<ServerState, "running">, string> = {
  stopped: "El server está apagado. Prendelo desde el Inicio para cambiar la lista blanca.",
  starting: "El server todavía está prendiendo. Cuando termine, vas a poder cambiar la lista blanca.",
  stopping: "El server está guardando el mundo: ahora no se puede cambiar la lista blanca.",
  problem: "El server tiene problemas y no está prendido: ahora no se puede cambiar la lista blanca.",
};

/** Por qué no se puede cambiar la lista ahora, o null si se puede. Los cambios van por la consola del server: tiene que estar prendido. */
export function whyNoWhitelistChanges({ state }: Pick<ServerStatus, "state">): string | null {
  return state === "running" ? null : NO_CHANGES[state];
}
