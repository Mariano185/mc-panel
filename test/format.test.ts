import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDayName, formatDuration, formatExactMoment, formatMoment, formatSpan } from "../src/lib/format.ts";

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
  assert.equal(formatExactMoment(at + 7000, now, "UTC"), "00:05:07");
  assert.equal(formatExactMoment(at - 3 * 3_600_000, now, "UTC"), "1/1 21:05:00");
});

test("el día se dice con palabras, y hoy y ayer por su nombre", () => {
  const day = (at: number, zone = "UTC") => formatDayName(at, Date.UTC(2026, 11, 26, 2), zone);
  assert.equal(day(Date.UTC(2026, 11, 26, 0, 5)), "Hoy, 26 de diciembre");
  assert.equal(day(Date.UTC(2026, 11, 25, 23)), "Ayer, 25 de diciembre");
  assert.equal(day(Date.UTC(2026, 11, 24, 23)), "Jueves, 24 de diciembre");
  // El mismo día de otro año no es hoy.
  assert.equal(day(Date.UTC(2025, 11, 26, 0, 5)), "Viernes, 26 de diciembre de 2025");
  assert.equal(day(Date.UTC(2020, 11, 25, 23)), "Viernes, 25 de diciembre de 2020");
  assert.equal(formatDayName(Date.UTC(2026, 11, 31, 12), Date.UTC(2027, 0, 1, 12), "UTC"), "Ayer, 31 de diciembre de 2026");
  // Allá todavía es 25.
  assert.equal(day(Date.UTC(2026, 11, 26, 0, 5), "America/Argentina/Buenos_Aires"), "Hoy, 25 de diciembre");
});

test("un rato se dice con los días que hacen falta", () => {
  const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 0, day, hour, minute);
  const now = at(31, 12);
  assert.equal(formatSpan(at(31, 9), at(31, 9, 5), now, "UTC"), "09:00 a 09:05");
  assert.equal(formatSpan(at(30, 20), at(30, 21), now, "UTC"), "30/1 20:00 a 21:00");
  // La medianoche es el final del día, no el principio del que sigue.
  assert.equal(formatSpan(at(30, 23), at(31, 0), now, "UTC"), "30/1 23:00 a 00:00");
  assert.equal(formatSpan(at(28, 22), at(31, 8, 20), now, "UTC"), "28/1 22:00 a 31/1 08:20");
  assert.equal(formatSpan(at(31, 2), at(31, 3), now, "America/Argentina/Buenos_Aires"), "30/1 23:00 a 00:00");
});
