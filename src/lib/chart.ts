import type { MetricsSample } from "../../agent/minecraft-server.ts";
import { KEEP_EVERY_MS } from "../../agent/recent.ts";

/** Si entre dos muestras pasó más que esto, ahí falta algo: el server estaba apagado o el agente no medía. */
export const GAP_MS = 1.5 * KEEP_EVERY_MS;

/** Lo mismo, entre muestras que resumen un tramo, como los minutos guardados: el hueco se mide con el tramo más largo. */
const gapBetween = (previous: MetricsSample | null, sample: MetricsSample) => Math.max(GAP_MS, 1.5 * Math.max(previous?.span ?? 0, sample.span ?? 0));

/** De 0 a 1: `x` de izquierda a derecha, `y` de abajo hacia arriba. */
export interface Point {
  x: number;
  y: number;
}

/** Los tramos de línea para dibujar un valor. En los huecos, y donde el valor no se pudo medir, la línea se corta. */
export function chartLines(samples: MetricsSample[], value: (sample: MetricsSample) => number | null, { from, to, max }: { from: number; to: number; max: number }): Point[][] {
  const lines: Point[][] = [];
  let previous: MetricsSample | null = null;
  for (const sample of samples) {
    if (sample.at < from || sample.at > to) continue;
    const measured = value(sample);
    if (measured === null) {
      previous = null;
      continue;
    }
    if (!previous || sample.at - previous.at > gapBetween(previous, sample)) lines.push([]);
    lines.at(-1)!.push({ x: (sample.at - from) / (to - from), y: Math.min(measured / max, 1) });
    previous = sample;
  }
  return lines;
}
