import { isIP, SocketAddress } from "node:net";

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

/** Una IP escrita siempre igual, para comparar: una IPv6 se puede escribir de varias formas. null si no es una IP. */
export function canonicalAddress(text: string): string | null {
  const family = isIP(text);
  if (family !== 6) return family === 4 ? text : null;
  return new SocketAddress({ address: text, family: "ipv6" }).address.replace(/^::ffff:(?=\d+\.)/, "");
}
