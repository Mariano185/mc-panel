import assert from "node:assert/strict";
import { test } from "node:test";
import { type Amounts, type Cheat, CHEAT_FILTERS, type CheatCommand, type CheatDetail } from "../agent/minecraft-server.ts";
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

test("de un comando se dice para qué lo usó, o se muestra como lo escribió", () => {
  const command = (command: CheatCommand, args = "", execute?: true) => texts({ kind: "command", command, args, ...(execute && { execute }) })[0];
  assert.equal(command("fly"), "ElZorro usó /fly para volar");
  assert.equal(command("god"), "ElZorro usó /god para ser invulnerable");
  assert.equal(command("give", "@s golden_apple 3"), "ElZorro usó /give para darse 3 manzanas doradas");
  assert.equal(command("give", "elzorro minecraft:diamond"), "ElZorro usó /give para darse 1 diamante");
  assert.equal(command("give", "Lunita22 beacon 2"), "ElZorro usó /give para darle 2 faros a Lunita22");
  assert.equal(command("give", "@a diamond 3"), "ElZorro usó /give @a diamond 3");
  assert.equal(command("give", "@s diamond_sword[damage=3] 1"), "ElZorro usó /give @s diamond_sword[damage=3] 1");
  assert.equal(command("give", "@s diamond 0"), "ElZorro usó /give @s diamond 0");
  assert.equal(command("give"), "ElZorro usó /give");
  // Puede estar mal escrito, y entonces el juego no le dio nada.
  assert.equal(command("give", "@s dimond 64"), "ElZorro usó /give @s dimond 64");
  assert.equal(command("fly", "Lunita22"), "ElZorro usó /fly Lunita22");
  assert.equal(command("effect", "give @s speed 60"), "ElZorro usó /effect give @s speed 60");
  // Adentro de /execute, @s puede ser otro.
  assert.equal(command("give", "@s diamond 3", true), "ElZorro usó /give @s diamond 3, con /execute");
});

test("del op y el creativo dados desde la consola se dice qué cuenta fue, si se sabe", () => {
  const panel = { console: true, typed: "da igual", by: "TintaRoja" } as const;
  assert.deepEqual(texts({ kind: "op", given: true, ...panel }, { kind: "op", given: false, ...panel }), [
    "ElZorro perdió el op por la cuenta TintaRoja, desde el panel", "ElZorro recibió op de la cuenta TintaRoja, desde el panel",
  ]);
  assert.deepEqual(texts({ kind: "mode", mode: "creative", ...panel }, { kind: "mode", mode: "survival", from: "creative", seconds: 540, ...panel }), [
    "ElZorro volvió a supervivencia por la cuenta TintaRoja, desde el panel, después de 9 min en creativo", "ElZorro quedó en creativo por la cuenta TintaRoja, desde el panel",
  ]);
  const unknown = { console: true, typed: "da igual" } as const;
  assert.deepEqual(texts({ kind: "mode", mode: "creative", from: "spectator", seconds: 40, ...unknown }, { kind: "mode", mode: "spectator", ...unknown }), [
    "ElZorro quedó en espectador desde la consola", "ElZorro quedó en creativo desde la consola, después de 40 s en espectador",
  ]);
});

/** Lo que se dice de un comando que salió de la consola, sin un jugador adelante. */
function fromConsole(typed: string, by?: string) {
  const [, before, command, args] = /^(execute .* run )?(\S+) ?(.*)$/.exec(typed)!;
  const [entry] = describeCheats([{ id: 1, at: 0, kind: "command", command: command as CheatCommand, args: args!, ...(before && { execute: true }), console: true, typed, ...(by && { by }) }]);
  assert.equal(entry!.player, undefined);
  return entry!.text;
}

test("de un comando mandado desde el panel se dice qué cuenta fue, sin confundirla con un jugador", () => {
  assert.equal(fromConsole("give Lunita22 diamond 3", "TintaRoja"), "La cuenta TintaRoja usó /give para darle 3 diamantes a Lunita22, desde el panel");
  // La cuenta y el jugador se pueden llamar igual, y no se sabe si son la misma persona.
  assert.equal(fromConsole("give Lunita22 diamond", "Lunita22"), "La cuenta Lunita22 usó /give para darle 1 diamante a Lunita22, desde el panel");
  assert.equal(fromConsole("effect give @a speed 60", "TintaRoja"), "La cuenta TintaRoja usó /effect give @a speed 60, desde el panel");
  assert.equal(fromConsole("execute as Lunita22 run give @s diamond", "TintaRoja"), "La cuenta TintaRoja usó /execute as Lunita22 run give @s diamond, desde el panel");
  assert.equal(fromConsole("fly Lunita22", "TintaRoja"), "La cuenta TintaRoja usó /fly Lunita22, desde el panel");
});

test("si no se sabe quién fue, se dice que salió de la consola", () => {
  assert.equal(fromConsole("give Lunita22 diamond 3"), "Desde la consola usaron /give para darle 3 diamantes a Lunita22");
  assert.equal(fromConsole("execute as Lunita22 run xp add @s 100"), "Desde la consola usaron /execute as Lunita22 run xp add @s 100");
});

test("cada tipo de trampa tiene su filtro en la dirección", () => {
  for (const kind of CHEAT_FILTERS) assert.deepEqual(readFilters(CHEAT_LOG, filtersSearch(CHEAT_LOG, { kind })), { kind });
});

test("los bloques se cuentan en total, y por tipo en el detalle", () => {
  const blocks = (placed: Amounts, broken: Amounts) => {
    const [{ text, detail }] = describeCheats([{ id: 1, at: 0, player: "ElZorro", kind: "blocks", placed, broken }]) as [LogEntry];
    return [text, detail];
  };
  assert.deepEqual(blocks({ glass: 12 }, { dirt: 4, stone: 30 }), ["rompió 34 bloques y puso 12 en creativo", "Rompió 30 de piedra y 4 de tierra. Puso 12 de vidrio."]);
  assert.deepEqual(blocks({ torch: 1 }, {}), ["puso 1 bloque en creativo", "Puso 1 antorcha."]);
});
