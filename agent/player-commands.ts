import { ActionError } from "./action-error.ts";
import { ipBanOf, ipBanReason, ipBansOf, isAddressBanned } from "./ip-bans.ts";
import { IP_PROBLEMS, type IpProblem, type Whitelist } from "./minecraft-server.ts";
import type { BannedIp } from "./player-files.ts";
import { sameName } from "./params.ts";

// Qué hay que escribir en la consola para cada cosa que se hace con los jugadores, y por qué no se puede si ya está hecha.

/** Lo que se sabe de alguien antes de echarlo, banearlo o sacarle el ban. */
export interface Target {
  /** Como lo escribe el juego: para banear a alguien que no está conectado, las mayúsculas cuentan. */
  name: string;
  online: boolean;
  /** Desde cuándo está o no está conectado. */
  since: number;
  /** Cómo figura en la lista de baneados. Puede ser con otras mayúsculas, o más de una vez. */
  bannedAs: string[];
  /** La IP desde la que entró por última vez, si se sabe. */
  address: string | undefined;
  /** Por qué no se puede banear esa IP, si hay un problema. */
  ipProblem?: IpProblem;
  /** Todas las IPs baneadas. */
  bannedIps: BannedIp[];
}

const refuse = (message: string): never => {
  throw new ActionError("invalid_state", message);
};

export const neverPlayed = (name: string) => new ActionError("not_found", `${name} nunca jugó en este server.`);

export function kickCommand({ name, online }: Target, reason?: string): string {
  if (!online) refuse(`${name} no está conectado.`);
  return withReason(`kick ${name}`, reason);
}

/** Cómo banear el nombre y, si se pidió y se puede, la IP. */
export function banCommands(target: Target, { withIp, reason }: { withIp: boolean; reason?: string }) {
  const { name, bannedAs, address, ipProblem, bannedIps } = target;
  if (bannedAs.length > 0) refuse(alreadyBanned(target, withIp));
  if (withIp && ipProblem) refuse(`${IP_PROBLEMS[ipProblem]}. No se cambió nada: se puede banear solo el nombre.`);
  // Si su IP ya está baneada, con otro motivo, queda como está: no hay nada que sumar.
  const addIp = withIp && address !== undefined && !isAddressBanned(address, bannedIps);
  return { byName: withReason(`ban ${name}`, reason), byIp: addIp ? { address, command: `ban-ip ${address} ${ipBanReason(name, reason)}` } : null };
}

/** Cómo sacarle el ban al nombre, si lo tiene, y liberar las IPs baneadas con su nombre. */
export function unbanCommands({ name, bannedAs, address, bannedIps }: Target) {
  const own = ipBansOf(name, bannedIps);
  if (bannedAs.length === 0 && own.length === 0) {
    refuse(`${name} no está baneado.${ipBanOf(name, address, bannedIps) ? " Su IP sí, por otro ban, que desde acá no se saca." : ""}`);
  }
  return {
    names: bannedAs.map((listed) => ({ listed, command: `pardon ${listed}` })),
    addresses: own.map((ban) => ({ address: ban.address, command: `pardon-ip ${ban.address}` })),
  };
}

export function whitelistSwitchCommand({ enabled }: Whitelist, wanted: boolean): string {
  if (enabled === wanted) refuse(`La lista blanca ya está ${wanted ? "prendida" : "apagada"}.`);
  return `whitelist ${wanted ? "on" : "off"}`;
}

/** Cómo figura alguien en la lista, sin que cuenten las mayúsculas. */
export const listedAs = ({ names }: Whitelist, name: string) => names.find((other) => sameName(other, name));

/** Cualquier nombre sirve, aunque nunca haya entrado. */
export function whitelistAddCommand(whitelist: Whitelist, name: string): string {
  const listed = listedAs(whitelist, name);
  if (listed) refuse(`${listed} ya está en la lista blanca.`);
  return `whitelist add ${name}`;
}

export function whitelistRemoveCommand(whitelist: Whitelist, name: string): string {
  return `whitelist remove ${listedAs(whitelist, name) ?? refuse(`${name} no está en la lista blanca.`)}`;
}

/** Un comando para echar o banear, con el motivo al final si hay. */
const withReason = (command: string, reason: string | undefined) => (reason ? `${command} ${reason}` : command);

/** Qué pasó si se pide banear a alguien que ya está baneado. */
function alreadyBanned({ name, address, bannedIps }: Target, withIp: boolean): string {
  const ipBan = ipBanOf(name, address, bannedIps);
  if (ipBan === "own") return `${name} ya estaba baneado, también por IP. No se cambió nada.`;
  if (ipBan === "other") return `${name} ya estaba baneado, y su IP también, por otro ban. No se cambió nada.`;
  const unchanged = `${name} ya estaba baneado, solo por el nombre. No se cambió nada`;
  return withIp && address !== undefined ? `${unchanged}: para banear también su IP, sacale el ban y volvé a banearlo.` : `${unchanged}.`;
}
