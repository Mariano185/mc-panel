import type { MetricsSample } from "../../agent/minecraft-server.ts";

/** Si entre dos muestras pasó más que esto, ahí falta algo: el server estaba apagado o el agente no medía. */
export const GAP_MS = 75 * 1000;

/** De 0 a 1: `x` de izquierda a derecha, `y` de abajo hacia arriba. */
export interface Point {
  x: number;
  y: number;
}

/** Los tramos de línea para dibujar un valor. En los huecos la línea se corta. */
export function chartLines(samples: MetricsSample[], value: (sample: MetricsSample) => number, { from, to, max }: { from: number; to: number; max: number }): Point[][] {
  const lines: Point[][] = [];
  let previous = -Infinity;
  for (const sample of samples) {
    if (sample.at < from || sample.at > to) continue;
    if (sample.at - previous > GAP_MS) lines.push([]);
    lines.at(-1)!.push({ x: (sample.at - from) / (to - from), y: Math.min(value(sample) / max, 1) });
    previous = sample.at;
  }
  return lines;
}
