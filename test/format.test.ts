import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDuration, formatMoment } from "../src/lib/format.ts";

test("las duraciones se leen con las dos unidades que importan", () => {
  const [S, M, H, D] = [1000, 60_000, 3_600_000, 86_400_000];
  const cases: [number, string][] = [
    [-5 * S, "0 s"], [0, "0 s"], [59.9 * S, "59 s"], [60 * S, "1 min"], [59 * M + 59 * S, "59 min"],
    [H, "1 h"], [4 * H + 56 * M, "4 h 56 min"], [D, "1 día"], [2 * D + 3 * H + 5 * M, "2 días 3 h"],
  ];
  for (const [ms, text] of cases) assert.equal(formatDuration(ms), text);
});

test("la hora sale en la zona horaria pedida, y con el día si no es hoy", () => {
  const now = Date.UTC(2026, 0, 2, 2, 30);
  const at = Date.UTC(2026, 0, 2, 0, 5);
  assert.equal(formatMoment(at, now, "America/Argentina/Buenos_Aires"), "21:05");
  assert.equal(formatMoment(at, now, "UTC"), "00:05");
  assert.equal(formatMoment(at - 3 * 3_600_000, now, "UTC"), "1/1 21:05");
});
