import type { MetricsSample } from "../../agent/minecraft-server.ts";
import { KEEP_EVERY_MS } from "../../agent/recent.ts";

/** Si entre dos muestras pasó más que esto, ahí falta algo: el server estaba apagado o el agente no medía. */
export const GAP_MS = 1.5 * KEEP_EVERY_MS;

/** De 0 a 1: `x` de izquierda a derecha, `y` de abajo hacia arriba. */
export interface Point {
  x: number;
  y: number;
}

/** Los tramos de línea para dibujar un valor. En los huecos, y donde el valor no se pudo medir, la línea se corta. */
export function chartLines(samples: MetricsSample[], value: (sample: MetricsSample) => number | null, { from, to, max }: { from: number; to: number; max: number }): Point[][] {
  const lines: Point[][] = [];
  let previous = -Infinity;
  for (const sample of samples) {
    if (sample.at < from || sample.at > to) continue;
    const measured = value(sample);
    if (measured === null) {
      previous = -Infinity;
      continue;
    }
    if (sample.at - previous > GAP_MS) lines.push([]);
    lines.at(-1)!.push({ x: (sample.at - from) / (to - from), y: Math.min(measured / max, 1) });
    previous = sample.at;
  }
  return lines;
}
