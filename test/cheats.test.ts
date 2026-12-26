import assert from "node:assert/strict";
import { test } from "node:test";
import { type Amounts, type Cheat, CHEAT_KINDS, type CheatDetail } from "../agent/minecraft-server.ts";
import { CHEAT_LOG, describeCheats } from "../src/lib/cheats.ts";
import { filtersSearch, type LogEntry, readFilters } from "../src/lib/logs.ts";

const texts = (...details: CheatDetail[]) => describeCheats(details.map((detail, i): Cheat => ({ id: i + 1, at: i * 1000, player: "ElZorro", ...detail }))).map(({ player, text }) => `${player} ${text}`);

test("los cambios de modo se cuentan en palabras, con lo más nuevo primero", () => {
  assert.deepEqual(texts({ kind: "mode", mode: "creative" }, { kind: "mode", mode: "survival", from: "creative", seconds: 540 }), [
    "ElZorro volvió a supervivencia, después de 9 min en creativo", "ElZorro se pasó a creativo",
  ]);
  assert.deepEqual(texts({ kind: "mode", mode: "creative", joined: true }), ["ElZorro entró en creativo"]);
  assert.deepEqual(texts({ kind: "mode", mode: "spectator" }), ["ElZorro se pasó a espectador"]);
  assert.deepEqual(texts({ kind: "mode", mode: "creative", from: "spectator", seconds: 40 }), ["ElZorro se pasó a creativo, después de 40 s en espectador"]);
});

test("lo que sacó va con los nombres en español, y lo que no entra queda en el detalle", () => {
  assert.deepEqual(texts({ kind: "take", items: { diamond_block: 10 } }), ["ElZorro sacó 10 bloques de diamante del creativo"]);
  assert.deepEqual(texts({ kind: "take", items: { constructor: 1, light_blue_glazed_terracotta: 2, totem_of_undying: 1 } }), ["ElZorro sacó 2 light blue glazed terracotta, 1 constructor y 1 tótem de la inmortalidad del creativo"]);
  const [short, long] = describeCheats([
    { id: 1, at: 0, player: "ElZorro", kind: "take", items: { beacon: 2, diamond: 32, gunpowder: 64, oak_log: 16, bow: 1 } },
    { id: 2, at: 1, player: "ElZorro", kind: "take", items: { beacon: 2 } },
  ]);
  assert.equal(short!.detail, undefined);
  assert.equal(long!.text, "sacó 64 de pólvora, 32 diamantes, 16 troncos de roble y otras 2 cosas del creativo");
  assert.equal(long!.detail, "64 de pólvora, 32 diamantes, 16 troncos de roble, 2 faros y 1 arco.");
});

test("del op se dice quién lo dio, si se sabe", () => {
  const op = (detail: { given: boolean; to?: string; console?: true }) => texts({ kind: "op", ...detail })[0];
  assert.equal(op({ given: true, to: "Lunita22" }), "ElZorro le dio op a Lunita22");
  assert.equal(op({ given: false, to: "Lunita22" }), "ElZorro le sacó el op a Lunita22");
  assert.equal(op({ given: false, to: "ElZorro" }), "ElZorro se sacó el op");
  assert.equal(op({ given: true, console: true }), "ElZorro recibió op desde la consola");
  assert.equal(op({ given: false, console: true }), "ElZorro perdió el op desde la consola");
  assert.equal(op({ given: true }), "ElZorro quedó como op");
  assert.equal(op({ given: false }), "ElZorro dejó de ser op");
});

test("cada tipo de trampa tiene su filtro en la dirección", () => {
  for (const kind of CHEAT_KINDS) assert.deepEqual(readFilters(CHEAT_LOG, filtersSearch(CHEAT_LOG, { kind })), { kind });
});

test("los bloques se cuentan en total, y por tipo en el detalle", () => {
  const blocks = (placed: Amounts, broken: Amounts) => {
    const [{ text, detail }] = describeCheats([{ id: 1, at: 0, player: "ElZorro", kind: "blocks", placed, broken }]) as [LogEntry];
    return [text, detail];
  };
  assert.deepEqual(blocks({ glass: 12 }, { dirt: 4, stone: 30 }), ["rompió 34 bloques y puso 12 en creativo", "Rompió 30 de piedra y 4 de tierra. Puso 12 de vidrio."]);
  assert.deepEqual(blocks({ torch: 1 }, {}), ["puso 1 bloque en creativo", "Puso 1 antorcha."]);
});
