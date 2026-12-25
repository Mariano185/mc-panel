import { type HistoryRange, type Measure, MEASURES, type MetricsSample, type UsageHistory, type UsagePoint } from "./minecraft-server.ts";
import { RANGE_LENGTH, RANGE_STEP } from "./ranges.ts";

const MINUTE = 60_000;

/** Si un valor es peor que otro: el TPS más bajo, o lo más alto de lo demás. */
export const isWorse = (measure: Measure, value: number, other: number) => (measure === "tps" ? value < other : value > other);

/** Suma otra muestra a una, que se queda con los peores valores de las dos. */
function keepWorst(sample: MetricsSample, other: MetricsSample) {
  if (other.tps !== null) sample.tps = sample.tps === null ? other.tps : Math.min(sample.tps, other.tps);
  sample.memoryMb = Math.max(sample.memoryMb, other.memoryMb);
  sample.cpuPercent = Math.max(sample.cpuPercent, other.cpuPercent);
  sample.players = Math.max(sample.players, other.players);
}

/** Suma una muestra a la de su minuto, que conserva los peores valores. Si es de otro minuto, devuelve uno nuevo. */
export function addToMinute(minute: MetricsSample | null, sample: MetricsSample): MetricsSample {
  const at = Math.floor(sample.at / MINUTE) * MINUTE;
  if (minute?.at !== at) return { ...sample, at };
  keepWorst(minute, sample);
  return minute;
}

/** En cuántos puntos se puede partir un paso. Con un server que se cae a cada rato, uno por hueco serían miles. */
const MAX_PIECES = 12;

/**
 * Arma el historial de un período con una muestra por minuto, de la más vieja a la más nueva. Es el mismo cálculo para
 * el server de verdad y para el simulado. `since` es desde cuándo hay historial.
 *
 * Un punto termina en cada múltiplo del paso, y también donde falta un minuto o donde se empieza o se deja de medir el
 * TPS. Así, por más que resuma, ningún hueco queda tapado. Si los huecos son demasiados, el último punto del paso junta
 * lo que queda y dice qué medidas los tienen.
 *
 * Los minutos se recorren una sola vez: 30 días son 43.000, y mientras tanto el agente no hace otra cosa.
 */
export function summarizeUsage(minutes: Iterable<MetricsSample>, { range, to, since }: { range: HistoryRange; to: number; since: number | null }): UsageHistory {
  const from = to - RANGE_LENGTH[range];
  const step = RANGE_STEP[range];
  const points: UsagePoint[] = [];
  const totals = MEASURES.map((measure) => ({ measure, sum: 0, count: 0, worst: 0, worstAt: 0 }));
  let last: UsagePoint | undefined;
  let pieces = 0;
  for (const minute of minutes) {
    const { at } = minute;
    if (at < from || at > to) continue;

    for (const total of totals) {
      const value = minute[total.measure];
      if (value === null) continue;
      // Si el peor se repite, queda la última vez.
      if (total.count === 0 || !isWorse(total.measure, total.worst, value)) {
        total.worst = value;
        total.worstAt = at;
      }
      total.sum += value;
      total.count++;
    }

    const sameStep = last !== undefined && Math.floor(at / step) === Math.floor(last.at / step);
    const missing = last !== undefined && at > last.at + last.span;
    const cut = missing || (minute.tps === null) !== (last?.tps === null);
    if (last && sameStep && (!cut || pieces === MAX_PIECES)) {
      if (cut) last.holes = missing ? MEASURES : (last.holes ?? ["tps"]);
      keepWorst(last, minute);
      last.span = at + MINUTE - last.at;
    } else {
      last = { ...minute, span: MINUTE };
      points.push(last);
      pieces = sameStep ? pieces + 1 : 1;
    }
  }
  const summary = Object.fromEntries(
    totals.map(({ measure, sum, count, worst, worstAt }) => [measure, count > 0 ? { average: sum / count, worst: { value: worst, at: worstAt } } : null]),
  ) as UsageHistory["summary"];
  return { range, from, to, since, points, summary };
}
