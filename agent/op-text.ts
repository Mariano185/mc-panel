import type { CheatDetail } from "./minecraft-server.ts";
import { sameName } from "./params.ts";

/** Quién recibió o perdió op, para poner después del nombre. Es lo mismo que dice el plugin en el chat. */
export function describeOp(player: string, op: Extract<CheatDetail, { kind: "op" }>): string {
  if ("to" in op) {
    if (sameName(player, op.to)) return op.given ? "se dio op" : "se sacó el op";
    return `${op.given ? "le dio op" : "le sacó el op"} a ${op.to}`;
  }
  if (op.console) return `${op.given ? "recibió op" : "perdió el op"} desde la consola`;
  return op.given ? "quedó como op" : "dejó de ser op";
}
