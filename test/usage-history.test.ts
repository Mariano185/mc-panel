import assert from "node:assert/strict";
import { test } from "node:test";
import { type HistoryRange, type Measure, MEASURES, type MetricsSample } from "../agent/minecraft-server.ts";
import { summarizeUsage } from "../agent/usage-history.ts";
import {
  chartDrawing, hasHoles, historyAddress, historyMoments, MEASURE_INFO, momentAt, pointedPlace, readRange, startNotice, timeTicks,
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
const ends = (lines: { x: number }[][]) => lines.map((points) => [points[0]!.x, points.at(-1)!.x]);

test("con datos de todo el período hay una sola línea, de punta a punta, y ningún hueco", () => {
  for (const [range, length] of Object.entries(LENGTH) as [HistoryRange, number][]) {
    const { lines, dots, gaps } = draw("tps", range, [{ from: length, to: 0 }]);
    assert.deepEqual(ends(lines), [[0, 1]], range);
    assert.deepEqual([dots, gaps], [[], []]);
    assert.ok(lines[0]!.every(({ y }) => y === 1));
  }
});

test("la línea pasa por el medio de cada tramo, a la altura de su peor valor", () => {
  const { lines } = draw("cpuPercent", "7d", [{ from: 2 * HOUR, to: HOUR, cpuPercent: 25 }, { from: HOUR, to: 0, cpuPercent: 75 }], 100);
  assert.equal(lines.length, 1);
  const [start, first, second, end] = lines[0]!;
  assert.deepEqual([start!.y, first!.y, second!.y, end!.y], [0.25, 0.25, 0.75, 0.75]);
  near(start!.x, x(2 * HOUR, 7 * DAY));
  near(first!.x, x(1.5 * HOUR, 7 * DAY));
  near(second!.x, x(0.5 * HOUR, 7 * DAY));
  assert.equal(end!.x, 1);
});

test("en un hueco la línea se corta justo donde empieza y sigue justo donde termina, por más corto que sea", () => {
  for (const [range, length] of Object.entries(LENGTH) as [HistoryRange, number][]) {
    // Un rato largo apagado, y un minuto solo que falta.
    const { lines, dots, gaps } = draw("memoryMb", range, [{ from: length, to: 23 * HOUR }, { from: 20 * HOUR, to: 9 * HOUR + MIN }, { from: 9 * HOUR, to: 0 }], 4096);
    assert.deepEqual([lines.length, dots.length, gaps.length], [3, 0, 2], range);
    near(lines[0]!.at(-1)!.x, x(23 * HOUR, length));
    near(gaps[0]!.from, x(23 * HOUR, length));
    near(gaps[0]!.to, x(20 * HOUR, length));
    near(lines[1]![0]!.x, x(20 * HOUR, length));
    near(gaps[1]!.from, x(9 * HOUR + MIN, length));
    near(gaps[1]!.to, x(9 * HOUR, length));
  }
});

test("una sola muestra se dibuja como un punto, más grande si no tiene nada cerca", () => {
  for (const range of ["24h", "7d", "30d"] as const) {
    const { lines, dots, gaps } = draw("players", range, [{ from: 12 * HOUR, to: 12 * HOUR - MIN }], 4);
    assert.deepEqual([lines.length, dots.length], [0, 1]);
    assert.deepEqual([dots[0]!.y, dots[0]!.alone], [0.5, true]);
    near(dots[0]!.x, x(12 * HOUR - MIN / 2, LENGTH[range]));
    // A cada lado, sin datos.
    assert.equal(gaps.length, 2);
    assert.deepEqual([gaps[0]!.from, gaps[1]!.to], [0, 1]);
  }
  // Pegado a una línea ya se ve: más grande taparía el hueco que hay en el medio.
  const { lines, dots } = draw("players", "30d", [{ from: 2 * DAY, to: HOUR }, { from: 59 * MIN, to: 58 * MIN }], 4);
  assert.deepEqual([lines.length, dots.map(({ alone }) => alone)], [1, [false]]);
});

test("un rato corto queda como un punto en su peor momento", () => {
  const stretches: Stretch[] = [{ from: 90 * MIN, to: 85 * MIN }, { from: 85 * MIN, to: 80 * MIN, tps: 12, cpuPercent: 90 }];
  for (const [measure, max, y] of [["tps", 20, 0.6], ["cpuPercent", 100, 0.9]] as const) {
    const { dots } = draw(measure, "24h", stretches, max);
    assert.deepEqual(dots.map((dot) => dot.y), [y]);
    near(dots[0]!.x, x(82.5 * MIN, DAY));
  }
});

test("sin TPS se corta solo la línea del TPS", () => {
  const stretches: Stretch[] = [{ from: 9 * HOUR, to: 6 * HOUR }, { from: 6 * HOUR, to: 3 * HOUR, tps: null }, { from: 3 * HOUR, to: 0 }];
  const tps = draw("tps", "7d", stretches);
  assert.equal(tps.lines.length, 2);
  near(tps.gaps[1]!.from, x(6 * HOUR, 7 * DAY));
  near(tps.gaps[1]!.to, x(3 * HOUR, 7 * DAY));
  const memory = draw("memoryMb", "7d", stretches, 4096);
  assert.deepEqual([memory.lines.length, memory.gaps.length], [1, 1]);
});

/** Un día entero de a tres minutos, con los que diga `third` en el último de cada tres. */
const flapping = (third: Partial<MetricsSample> | null) =>
  Array.from({ length: 480 }, (_, i): Stretch[] => {
    const from = 3 * DAY - 3 * i * MIN;
    return [{ from, to: from - 2 * MIN }, ...(third ? [{ from: from - 2 * MIN, to: from - 3 * MIN, ...third }] : [])];
  }).flat();

test("donde hay demasiados huecos no pasa ninguna línea: quedan puntos sueltos, y el peor momento está", () => {
  for (const range of ["7d", "30d"] as const) {
    const [start, end] = [x(3 * DAY, LENGTH[range]), x(2 * DAY + MIN, LENGTH[range])];
    const stretches = [{ from: 4 * DAY, to: 3 * DAY }, ...flapping(null), { from: 2 * DAY, to: 0 }];
    // El último minuto que se midió antes de uno de los huecos, el del medio del día.
    stretches[241]!.cpuPercent = 97;
    const { lines, dots, gaps } = draw("cpuPercent", range, stretches, 100);
    assert.deepEqual(lines.length, 2, range);
    assert.ok(lines[0]!.at(-1)!.x <= start + (3 * MIN) / LENGTH[range] && lines[1]![0]!.x >= end - 1e-9, range);
    const marked = gaps.filter(({ from }) => from > start).reduce((sum, { from, to }) => sum + to - from, 0);
    assert.ok(marked > 0.6 * (end - start) && marked <= end - start, `${marked / (end - start)}`);
    assert.ok(dots.some(({ y }) => y === 0.97), range);
    // No están tan juntos como para parecer una línea: como mucho hay dos seguidos.
    const inside = dots.filter((dot) => dot.x > start && dot.x < end);
    assert.ok(inside.length >= 3, `${inside.length} puntos`);
    inside.slice(2).forEach((dot, i) => assert.ok(dot.x - inside[i]!.x > 0.009, `${dot.x - inside[i]!.x}`));
  }
});

test("si solo va y viene el TPS, las demás medidas no tienen huecos", () => {
  const data = history("30d", [{ from: 4 * DAY, to: 3 * DAY }, ...flapping({ tps: null }), { from: 2 * DAY, to: 0 }]);
  const moments = historyMoments(data);
  const joined = moments.filter(({ point }) => point?.holes);
  assert.ok(joined.length >= 6, `${joined.length}`);
  for (const { point } of joined) assert.deepEqual(MEASURES.map((measure) => hasHoles(point!, measure)), [true, false, false, false]);
  const drawing = (measure: Measure) => chartDrawing(moments, measure, { from: data.from, to: data.to, max: 4096 });
  assert.ok(drawing("tps").gaps.length > 1);
  for (const measure of ["memoryMb", "cpuPercent", "players"] as const) {
    const { lines, dots, gaps } = drawing(measure);
    // Una sola línea sin cortes, y el rato de antes, que no tiene historial.
    assert.deepEqual([lines.length, dots.length, gaps.length], [1, 0, 1], measure);
  }
});

test("con el mouse cerca de un punto suelto se señala ese punto, aunque haya durado menos que un píxel", () => {
  const width = 433;
  for (const [range, length] of Object.entries(LENGTH) as [HistoryRange, number][]) {
    for (const minutes of [1, 20]) {
      const data = history(range, [{ from: 12 * HOUR, to: 12 * HOUR - minutes * MIN }]);
      const moments = historyMoments(data);
      const drawing = chartDrawing(moments, "players", { from: data.from, to: data.to, max: 4 });
      // El mouse va de a píxeles enteros, y el gráfico no siempre empieza en uno.
      for (const offset of [0, 0.3, 0.5]) {
        const measured = Array.from({ length: width }, (_, pixel) => pointedPlace((pixel + offset) / width, 1 / width, drawing))
          .map((place) => moments[momentAt(moments, data.from + place * length)]!.point !== null);
        const reached = measured.filter(Boolean).length;
        assert.ok(reached >= 5, `${range}, ${minutes} min: ${reached} píxeles`);
        // Y un poco más allá, el hueco.
        assert.ok(reached <= 7 + (minutes * MIN * width) / length, `${range}, ${minutes} min: ${reached} píxeles`);
      }
    }
  }
});

test("un hueco más corto que un píxel también se puede señalar donde se ve", () => {
  const width = 433;
  const data = history("30d", [{ from: 30 * DAY, to: 12 * HOUR + MIN }, { from: 12 * HOUR, to: 0 }]);
  const moments = historyMoments(data);
  const drawing = chartDrawing(moments, "tps", { from: data.from, to: data.to, max: 20 });
  for (const offset of [0, 0.3, 0.5]) {
    const holes = Array.from({ length: width }, (_, pixel) => pointedPlace((pixel + offset) / width, 1 / width, drawing))
      .filter((place) => moments[momentAt(moments, data.from + place * 30 * DAY)]!.point === null);
    assert.ok(holes.length >= 1 && holes.length <= 3, `${holes.length} píxeles`);
  }
});

test("un valor más alto que el máximo no se sale del gráfico", () => {
  const { lines } = draw("cpuPercent", "24h", [{ from: HOUR, to: 0, cpuPercent: 100.4 }], 100);
  assert.ok(lines[0]!.every(({ y }) => y === 1));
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

test("cada valor lleva su unidad, con un decimal como mucho", () => {
  assert.deepEqual(
    (["tps", "memoryMb", "cpuPercent", "players"] as const).map((measure) => MEASURE_INFO[measure].format(measure === "memoryMb" ? 2355 : 19.94)),
    ["19,9", "2,3 GB", "19,9 %", "19,9"],
  );
  assert.equal(MEASURE_INFO.tps.format(20), "20");
});

test("la escala llega a un número redondo que se puede partir al medio, y nada queda afuera", () => {
  const top = (measure: Measure, highest: number, memoryLimitMb: number | null = null) => MEASURE_INFO[measure].top(highest, memoryLimitMb);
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
