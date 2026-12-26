import { BlockList, isIP } from "node:net";
import { publicOrigin } from "./public-url.ts";

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8);
LOOPBACK.addAddress("::1", "ipv6");

/** Si la conexión salió de esta misma máquina. Con el panel en una dirección de la red, lo de adentro llega desde esa misma. */
const isThisMachine = (address: string) => LOOPBACK.check(address, isIP(address) === 6 ? "ipv6" : "ipv4") || address === process.env.HOST;

/**
 * Desde dónde se conecta quien mira el panel. `connection` es la otra punta de la conexión: si es un proxy de esta máquina,
 * la dirección es la última de `X-Forwarded-For`, que es la que agregó él. Las de antes las puede haber escrito cualquiera.
 */
export function visitorAddress(connection: string, forwardedFor: string | null): string {
  if (!publicOrigin() || !isThisMachine(connection)) return connection;
  const last = forwardedFor?.split(",").at(-1)!.trim() ?? "";
  return isIP(last) ? last : connection;
}
