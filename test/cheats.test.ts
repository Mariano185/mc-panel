import assert from "node:assert/strict";
import { test } from "node:test";
import type { Cheat, CheatDetail } from "../agent/minecraft-server.ts";
import { describeCheats } from "../src/lib/cheats.ts";

const texts = (...details: CheatDetail[]) => describeCheats(details.map((detail, i): Cheat => ({ id: i + 1, at: i * 1000, player: "ElZorro", ...detail }))).map(({ player, text }) => `${player} ${text}`);

test("los cambios de modo se cuentan en palabras, con lo más nuevo primero", () => {
  assert.deepEqual(texts({ kind: "mode", mode: "creative" }, { kind: "mode", mode: "survival", from: "creative", seconds: 540 }), [
    "ElZorro volvió a supervivencia, después de 9 min en creativo", "ElZorro se pasó a creativo",
  ]);
  assert.deepEqual(texts({ kind: "mode", mode: "creative", joined: true }), ["ElZorro entró en creativo"]);
  assert.deepEqual(texts({ kind: "mode", mode: "spectator" }), ["ElZorro se pasó a espectador"]);
  assert.deepEqual(texts({ kind: "mode", mode: "creative", from: "spectator", seconds: 40 }), ["ElZorro se pasó a creativo, después de 40 s en espectador"]);
});
