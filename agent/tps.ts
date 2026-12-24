/** El TPS del último minuto en la respuesta de `tps`: `§6TPS from last 1m, 5m, 15m: §a19.8§r, …`. null si no se puede leer. */
export function parseTps(reply: string): number | null {
  const plain = reply.replace(/§./g, "");
  const found = /TPS from last 1m, 5m, 15m: \*?(\d+(?:\.\d+)?)/.exec(plain);
  return found ? Number(found[1]) : null;
}
