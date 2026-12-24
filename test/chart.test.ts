import assert from "node:assert/strict";
import { test } from "node:test";
import { addSample } from "../agent/recent.ts";
import type { MetricsSample } from "../agent/minecraft-server.ts";
import { chartLines } from "../src/lib/chart.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const NOON = Date.UTC(2026, 0, 1, 12);

const sample = (at: number, players = 0): MetricsSample => ({ at, tps: 20, memoryMb: 2048, cpuPercent: 10, players });
const players = ({ players }: MetricsSample) => players;

test("la línea va de una punta a la otra del rato que se muestra", () => {
  const samples = [sample(NOON, 0), sample(NOON + 30 * SECOND, 5), sample(NOON + 60 * SECOND, 10)];
  assert.deepEqual(chartLines(samples, players, { from: NOON, to: NOON + MINUTE, max: 10 }), [[{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }]]);
});

test("donde faltan muestras la línea se corta: no se inventa lo que no se midió", () => {
  const on = [0, 30, 60, 90].map((seconds) => sample(NOON + seconds * SECOND, 2));
  const later = [600, 630].map((seconds) => sample(NOON + seconds * SECOND, 4));
  const lines = chartLines([...on, ...later], players, { from: NOON, to: NOON + 20 * MINUTE, max: 4 });
  assert.deepEqual(lines.map((line) => line.length), [4, 2]);
  assert.equal(lines[0]!.at(-1)!.x, 0.075);
  assert.equal(lines[1]![0]!.x, 0.5);
  // Lo que falta al final también queda vacío.
  assert.equal(lines[1]!.at(-1)!.x, 0.525);
});

test("también se ve un corte de un minuto, que es lo que tarda en volver de una caída", () => {
  let samples: MetricsSample[] = [];
  for (let at = NOON; at <= NOON + 20 * MINUTE; at += 2 * SECOND) {
    if (at > NOON + 10 * MINUTE && at < NOON + 11 * MINUTE) continue;
    samples = addSample(samples, sample(at));
  }
  assert.equal(chartLines(samples, players, { from: NOON, to: NOON + 20 * MINUTE, max: 1 }).length, 2);
});

test("sin muestras no hay línea, y una sola suelta también se ve", () => {
  const range = { from: NOON, to: NOON + 60 * MINUTE, max: 20 };
  assert.deepEqual(chartLines([], players, range), []);
  assert.deepEqual(chartLines([sample(NOON - MINUTE), sample(NOON + 61 * MINUTE)], players, range), []);
  assert.deepEqual(chartLines([sample(NOON + 30 * MINUTE, 10)], players, range), [[{ x: 0.5, y: 0.5 }]]);
});

test("un valor más alto que el máximo no se sale del gráfico", () => {
  assert.deepEqual(chartLines([sample(NOON, 30)], players, { from: NOON, to: NOON + MINUTE, max: 20 }), [[{ x: 0, y: 1 }]]);
});

test("una hora de muestras cada 2 segundos se guarda en pocas, y siempre con la última", () => {
  let samples: MetricsSample[] = [];
  for (let at = NOON; at <= NOON + 90 * MINUTE; at += 2 * SECOND) {
    samples = addSample(samples, sample(at));
    assert.equal(samples.at(-1)!.at, at);
  }
  assert.ok(samples.length >= 115 && samples.length <= 135, `quedaron ${samples.length}`);
  assert.ok(samples[0]!.at > NOON + 29 * MINUTE);
  // Prendido todo el tiempo, no puede quedar ningún hueco.
  assert.equal(chartLines(samples, players, { from: NOON + 30 * MINUTE, to: NOON + 90 * MINUTE, max: 1 }).length, 1);
});

test("un TPS sin datos corta la línea, igual que un hueco", () => {
  const samples = [0, 2, 4, 6].map((seconds) => ({ ...sample(NOON + seconds * SECOND), tps: seconds === 4 ? null : 20 }));
  const lines = chartLines(samples, ({ tps }) => tps, { from: NOON, to: NOON + 6 * SECOND, max: 20 });
  assert.deepEqual(lines.map((line) => line.map(({ x }) => Math.round(x * 3))), [[0, 1], [3]]);
});

test("las muestras que resumen un minuto, como las guardadas, se dibujan seguidas, y un minuto que falta se nota", () => {
  const minutes = [0, 1, 2, 4, 5].map((minute) => ({ ...sample(NOON + minute * MINUTE), span: MINUTE }));
  const live = [330, 360].map((seconds) => sample(NOON + seconds * SECOND));
  const lines = chartLines([...minutes, ...live], players, { from: NOON, to: NOON + 6 * MINUTE, max: 1 });
  assert.deepEqual(lines.map((line) => line.length), [3, 4]);
});
