import { isIP, SocketAddress } from "node:net";
import type { IpBan } from "./minecraft-server.ts";
import type { BannedIp } from "./player-files.ts";

/**
 * El motivo del ban de una IP lleva el nombre del jugador: el juego no anota de quién es cada IP, y así se sabe
 * cuál liberar al sacarle el ban. El jugador baneado puede ver este motivo.
 */
export const ipBanReason = (name: string, reason?: string) => (reason ? `${name}: ${reason}` : name);

/** Si el ban de una IP es de ese jugador, según su motivo. En Minecraft los nombres no distinguen mayúsculas. */
export function isIpBanOf(reason: string, name: string): boolean {
  const [said, wanted] = [reason.toLowerCase(), name.toLowerCase()];
  return said === wanted || said.startsWith(`${wanted}: `);
}

/** Los bans de IP que son de ese jugador. */
export const ipBansOf = (name: string, bannedIps: BannedIp[]) => bannedIps.filter(({ reason }) => isIpBanOf(reason, name));

export const isAddressBanned = (address: string | undefined, bannedIps: BannedIp[]) => bannedIps.some((ban) => ban.address === address);

/** Si la IP de un jugador está baneada: con su nombre en el motivo, o la que se le conoce. Así se sabe qué se libera al sacarle el ban. */
export function ipBanOf(name: string, address: string | undefined, bannedIps: BannedIp[]): IpBan {
  if (ipBansOf(name, bannedIps).length > 0) return "own";
  return isAddressBanned(address, bannedIps) ? "other" : null;
}

/** Una IP escrita siempre igual, para comparar: una IPv6 se puede escribir de varias formas. null si no es una IP. */
export function canonicalAddress(text: string): string | null {
  const family = isIP(text);
  if (family !== 6) return family === 4 ? text : null;
  return new SocketAddress({ address: text, family: "ipv6" }).address.replace(/^::ffff:(?=\d+\.)/, "");
}
