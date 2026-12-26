import { BlockList, isIP } from "node:net";
import { publicOrigin } from "./public-url.ts";

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8);
LOOPBACK.addAddress("::1", "ipv6");

/** Si la conexión salió de esta misma máquina. Con el panel en una dirección de la red, lo de adentro llega desde esa misma. */
const isThisMachine = (ip: string) => LOOPBACK.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4") || ip === process.env.HOST;

/**
 * Desde dónde se conecta quien mira el panel. `connection` es la otra punta de la conexión: si es un proxy de esta máquina,
 * la IP es la última de `X-Forwarded-For`, que es la que agregó él. Las de antes las puede haber escrito cualquiera.
 */
export function visitorIp(connection: string, forwardedFor: string | null): string {
  if (!publicOrigin() || !isThisMachine(connection)) return sharedPart(connection);
  const last = forwardedFor?.split(",").at(-1)!.trim() ?? "";
  return sharedPart(isIP(last) ? last : connection);
}

/** En IPv6 una casa tiene una red entera (/64): se la toma como una sola, porque si no cada intento podría venir de otra IP. */
function sharedPart(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  // La dirección escrita siempre igual, sin la placa de red (`%eth0`).
  const [start, end] = new URL(`http://[${ip.split("%")[0]}]`).hostname.slice(1, -1).split("::") as [string, string?];
  const [left, right] = [start, end ?? ""].map((part) => part.split(":").filter(Boolean)) as [string[], string[]];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  // Una de IPv4, escrita como IPv6.
  if (groups.slice(0, 6).join(":") === "0:0:0:0:0:ffff") return groups.slice(6).flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]).join(".");
  return `${groups.slice(0, 4).join(":")}::/64`;
}
