import assert from "node:assert/strict";
import { test } from "node:test";
import type { HistoryRange, Measure, MetricsSample } from "../agent/minecraft-server.ts";
import { summarizeUsage } from "../agent/usage-history.ts";
import {
  chartDrawing, chartTop, formatMeasure, historyAddress, historyMoments, momentAt, momentText, readRange, startNotice, timeTicks,
} from "../src/lib/usage-history.ts";

// Un lugar donde en invierno son 5 horas menos que UTC y en verano 4.
process.env.TZ = "America/New_York";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 0, 31, 12);
const LENGTH: Record<HistoryRange, number> = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY };
const COMMON = { tps: 20, memoryMb: 2048, cpuPercent: 50, players: 2 };

type Stretch = { from: number; to: number } & Partial<Omit<MetricsSample, "at">>;

/** El historial que daría el agente con un minuto guardado atrás del otro en cada rato. Los ratos van en milisegundos antes de ahora. */
function history(range: HistoryRange, stretches: Stretch[], since = NOW - 30 * DAY) {
  const minutes = stretches.flatMap(({ from, to, ...values }) =>
    Array.from({ length: (from - to) / MIN }, (_, i): MetricsSample => ({ at: NOW - from + i * MIN, ...COMMON, ...values })));
  return summarizeUsage(minutes, { range, to: NOW, since });
}

const draw = (measure: Measure, range: HistoryRange, stretches: Stretch[], max = 20) => {
  const data = history(range, stretches);
  return chartDrawing(historyMoments(data), measure, { from: data.from, to: data.to, max });
};
/** De 0 a 1, cuánto antes de ahora es un momento en un período. */
const x = (ago: number, length: number) => 1 - ago / length;
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} en vez de ${expected}`);
/** De dónde a dónde va cada línea. */
const ends = (lines: { points: { x: number }[] }[]) => lines.map(({ points }) => [points[0]!.x, points.at(-1)!.x]);

test("con datos de todo el período hay una sola línea, de punta a punta, y ningún hueco", () => {
  for (const [range, length] of Object.entries(LENGTH) as [HistoryRange, number][]) {
    const { lines, gaps } = draw("tps", range, [{ from: length, to: 0 }]);
    assert.deepEqual(ends(lines), [[0, 1]], range);
    assert.deepEqual(gaps, []);
    assert.ok(lines[0]!.points.every(({ y }) => y === 1));
  }
});

test("la línea pasa por el medio de cada tramo, a la altura de su peor valor", () => {
  const { lines } = draw("cpuPercent", "24h", [{ from: 10 * MIN, to: 5 * MIN, cpuPercent: 25 }, { from: 5 * MIN, to: 0, cpuPercent: 75 }], 100);
  assert.equal(lines.length, 1);
  const [start, first, second, end] = lines[0]!.points;
  assert.deepEqual([start!.y, first!.y, second!.y, end!.y], [0.25, 0.25, 0.75, 0.75]);
  near(start!.x, x(10 * MIN, DAY));
  near(first!.x, x(7.5 * MIN, DAY));
  near(second!.x, x(2.5 * MIN, DAY));
  assert.equal(end!.x, 1);
});

test("en un hueco la línea se corta justo donde empieza y sigue justo donde termina, por más corto que sea", () => {
  for (const [range, length] of Object.entries(LENGTH) as [HistoryRange, number][]) {
    // Un rato largo apagado, y un minuto solo que falta.
    const { lines, gaps } = draw("memoryMb", range, [{ from: length, to: 10 * HOUR }, { from: 7 * HOUR, to: 61 * MIN }, { from: HOUR, to: 0 }], 4096);
    assert.equal(lines.length, 3, range);
    assert.equal(gaps.length, 2, range);
    near(lines[0]!.points.at(-1)!.x, x(10 * HOUR, length));
    near(gaps[0]!.from, x(10 * HOUR, length));
    near(gaps[0]!.to, x(7 * HOUR, length));
    near(lines[1]!.points[0]!.x, x(7 * HOUR, length));
    near(gaps[1]!.from, x(61 * MIN, length));
    near(gaps[1]!.to, x(HOUR, length));
    assert.ok(lines.every(({ kind }) => kind !== "alone"));
  }
});

test("una sola muestra también se dibuja, y se sabe que está suelta para que se vea", () => {
  for (const range of ["24h", "7d", "30d"] as const) {
    const { lines, gaps } = draw("players", range, [{ from: 5 * HOUR, to: 5 * HOUR - MIN }], 4);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.kind, "alone");
    assert.ok(lines[0]!.points.every(({ y }) => y === 0.5));
    // A cada lado, sin datos.
    assert.equal(gaps.length, 2);
    assert.deepEqual([gaps[0]!.from, gaps[1]!.to], [0, 1]);
  }
  // Pegada a otra línea ya se ve: agrandarla taparía el hueco que hay en el medio.
  const { lines } = draw("players", "30d", [{ from: 2 * DAY, to: HOUR }, { from: 59 * MIN, to: 58 * MIN }], 4);
  assert.deepEqual(lines.map(({ kind }) => kind), ["line", "speck"]);
});

test("sin TPS se corta solo la línea del TPS", () => {
  const stretches: Stretch[] = [{ from: 5 * HOUR, to: 4 * HOUR }, { from: 4 * HOUR, to: 3 * HOUR, tps: null }, { from: 3 * HOUR, to: 0 }];
  const tps = draw("tps", "7d", stretches);
  assert.equal(tps.lines.length, 2);
  near(tps.gaps[1]!.from, x(4 * HOUR, 7 * DAY));
  near(tps.gaps[1]!.to, x(3 * HOUR, 7 * DAY));
  const memory = draw("memoryMb", "7d", stretches, 4096);
  assert.deepEqual([memory.lines.length, memory.gaps.length], [1, 1]);
});

test("un punto que junta demasiados cortes se marca como hueco, aunque tenga valores", () => {
  const flapping = Array.from({ length: 80 }, (_, i): Stretch => ({ from: 4 * HOUR - 3 * i * MIN, to: 4 * HOUR - (3 * i + 1) * MIN }));
  const { gaps } = draw("cpuPercent", "30d", flapping, 100);
  // Las líneas no tapan ningún hueco de verdad, y donde hay valores con cortes también queda marcado.
  assert.deepEqual(gaps.filter(({ partial }) => partial).length, 1);
  const marked = gaps.filter(({ to }) => to > x(4 * HOUR, 30 * DAY)).reduce((sum, { from, to }) => sum + to - Math.max(from, x(4 * HOUR, 30 * DAY)), 0);
  assert.ok(marked * 30 * DAY > 3.5 * HOUR, `${(marked * 30 * DAY) / HOUR} h`);
});

test("un valor más alto que el máximo no se sale del gráfico", () => {
  const { lines } = draw("cpuPercent", "24h", [{ from: HOUR, to: 0, cpuPercent: 100.4 }], 100);
  assert.ok(lines[0]!.points.every(({ y }) => y === 1));
});

test("los momentos van seguidos: cada tramo y cada hueco, en orden", () => {
  const data = history("7d", [{ from: 5 * HOUR, to: 4 * HOUR }, { from: 2 * HOUR, to: HOUR }]);
  const moments = historyMoments(data);
  assert.deepEqual(moments.map(({ from, to, point }) => [(NOW - from) / HOUR, (NOW - to) / HOUR, point !== null]), [
    [7 * 24, 5, false], [5, 4, true], [4, 2, false], [2, 1, true], [1, 0, false],
  ]);
  const at = (ago: number) => momentAt(moments, NOW - ago);
  assert.deepEqual([at(100 * HOUR), at(4.5 * HOUR), at(3 * HOUR), at(2 * HOUR), at(0)], [0, 1, 2, 3, 4]);
  // Afuera del período, el más cercano.
  assert.deepEqual([at(1000 * DAY), at(-DAY)], [0, 4]);
  assert.deepEqual(historyMoments(history("7d", [])), []);
});

test("el minuto que está corriendo todavía no se guardó: no es un hueco", () => {
  const running = historyMoments(history("24h", [{ from: DAY - MIN, to: MIN }]));
  assert.ok(running.every(({ point }) => point !== null));
  const off = historyMoments(history("24h", [{ from: DAY, to: 5 * MIN }]));
  assert.deepEqual([off.at(-1)!.point, off.at(-1)!.to], [null, NOW]);
});

test("cada momento se dice con su hora local, y si no hay datos o hubo cortes, lo dice", () => {
  const zone = "America/Argentina/Buenos_Aires";
  const [before, point] = historyMoments(history("7d", [{ from: 24 * HOUR, to: 23 * HOUR }]));
  assert.equal(momentText(point!, NOW, zone), "30/1 09:00 a 10:00");
  assert.equal(momentText(before!, NOW, zone), "24/1 09:00 a 30/1 09:00");
  assert.equal(momentText({ ...point!, point: { ...point!.point!, interrupted: true } }, NOW, zone), "30/1 09:00 a 10:00, con cortes");
});

test("cada valor lleva su unidad, con un decimal como mucho", () => {
  assert.deepEqual(
    (["tps", "memoryMb", "cpuPercent", "players"] as const).map((measure) => formatMeasure(measure, measure === "memoryMb" ? 2355 : 19.94)),
    ["19,9", "2,3 GB", "19,9 %", "19,9"],
  );
  assert.equal(formatMeasure("tps", 20), "20");
});

test("la escala llega a un número redondo que se puede partir al medio, y nada queda afuera", () => {
  const top = (measure: Measure, highest: number, memoryLimitMb: number | null = null) => chartTop(measure, highest, memoryLimitMb);
  assert.equal(top("tps", 20), 20);
  assert.equal(top("cpuPercent", 12), 100);
  // Con poca gente, un gráfico hasta el máximo del server sería una línea pegada al piso.
  assert.deepEqual([top("players", 0), top("players", 3), top("players", 5), top("players", 20)], [4, 4, 6, 20]);
  const GB = 1024;
  // El simulado dice cuánta memoria tiene como máximo; del verdadero no se sabe, y puede usar más que lo que dice.
  assert.deepEqual([top("memoryMb", 2.6 * GB, 4 * GB), top("memoryMb", 4.7 * GB, 4 * GB), top("memoryMb", 4.7 * GB), top("memoryMb", 0.7 * GB)], [4 * GB, 6 * GB, 6 * GB, 1 * GB]);
});

test("las horas y los días de abajo son los locales, también si cambia la hora", () => {
  const labels = (range: HistoryRange, to: number) => timeTicks({ range, from: to - LENGTH[range], to }).map(({ label }) => label);
  assert.deepEqual(labels("24h", NOW + 30 * MIN), ["08:00", "12:00", "16:00", "20:00", "00:00", "04:00"]);
  assert.deepEqual(labels("7d", NOW), ["25/1", "26/1", "27/1", "28/1", "29/1", "30/1", "31/1"]);
  assert.deepEqual(labels("30d", NOW), ["6/1", "11/1", "16/1", "21/1", "26/1", "31/1"]);
  assert.equal(timeTicks({ range: "7d", from: NOW - 7 * DAY, to: NOW })[0]!.at, Date.UTC(2026, 0, 25, 5));
  // El 8 de marzo de 2026 a las 2 pasan a ser las 3.
  const change = Date.UTC(2026, 2, 8, 20);
  assert.deepEqual(labels("24h", change), ["16:00", "20:00", "00:00", "04:00", "08:00", "12:00", "16:00"]);
  assert.deepEqual(timeTicks({ range: "7d", from: change - 5 * DAY, to: change + 2 * DAY }).slice(-3).map(({ at }) => at), [
    Date.UTC(2026, 2, 8, 5), Date.UTC(2026, 2, 9, 4), Date.UTC(2026, 2, 10, 4),
  ]);
});

test("si el historial empieza adentro del período, dice desde cuándo hay", () => {
  const notice = (range: HistoryRange, since: number | null) => startNotice({ from: NOW - LENGTH[range], to: NOW, since }, "UTC");
  assert.equal(notice("24h", NOW - 3 * HOUR), "Hay historial desde hoy a las 09:00.");
  assert.equal(notice("7d", NOW - 2 * DAY), "Hay historial desde el 29/1 a las 12:00.");
  assert.equal(notice("24h", NOW - 2 * DAY), null);
  assert.equal(notice("24h", null), "Todavía no hay historial: el agente guarda una muestra por minuto mientras el server está prendido.");
  // Lo de más de 30 días se va borrando de a un minuto: no es que recién empiece.
  assert.equal(notice("30d", NOW - 30 * DAY + MIN), null);
});

test("el período va en la dirección de la página, y lo que no se entiende queda como de entrada", () => {
  assert.deepEqual(["", "?periodo=7d", "?periodo=30d&otra=1", "?periodo=24h", "?periodo=1h", "?periodo=toString"].map(readRange), ["24h", "7d", "30d", "24h", "24h", "24h"]);
  assert.deepEqual([historyAddress("24h"), historyAddress("7d"), historyAddress("30d")], ["/graficos", "/graficos?periodo=7d", "/graficos?periodo=30d"]);
});
