import { type HistoryRange, type Measure, type MeasureSummary, MEASURES, type MetricsSample, type UsageHistory, type UsagePoint } from "./minecraft-server.ts";
import { RANGE_LENGTH, RANGE_STEP } from "./ranges.ts";

const MINUTE = 60_000;

/** Suma otra muestra a una, que se queda con los peores valores de las dos: el TPS más bajo y lo más alto de lo demás. */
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

/** En cuántos puntos se puede partir un paso. Con un server que se cae a cada rato, uno por corte serían miles. */
const MAX_PIECES = 12;

/**
 * Arma el historial de un período con una muestra por minuto, de la más vieja a la más nueva. Es el mismo cálculo para
 * el server de verdad y para el simulado. `since` es desde cuándo hay historial.
 *
 * Un punto termina en cada múltiplo del paso, y también donde falta un minuto o donde se empieza o se deja de medir el
 * TPS. Así, por más que resuma, ningún hueco queda tapado. Si los cortes son demasiados, el último punto del paso junta
 * lo que queda y lo dice.
 */
export function summarizeUsage(minutes: MetricsSample[], { range, to, since }: { range: HistoryRange; to: number; since: number | null }): UsageHistory {
  const from = to - RANGE_LENGTH[range];
  const inRange = minutes.filter(({ at }) => at >= from && at <= to);
  const summary = Object.fromEntries(MEASURES.map((measure) => [measure, summarizeMeasure(inRange, measure)])) as UsageHistory["summary"];
  return { range, from, to, since, points: joinMinutes(inRange, RANGE_STEP[range]), summary };
}

function joinMinutes(minutes: MetricsSample[], step: number): UsagePoint[] {
  const points: UsagePoint[] = [];
  let pieces = 0;
  for (const minute of minutes) {
    const last = points.at(-1);
    const sameStep = last !== undefined && Math.floor(minute.at / step) === Math.floor(last.at / step);
    const cut = last === undefined || minute.at > last.at + last.span || (minute.tps === null) !== (last.tps === null);
    if (sameStep && (!cut || pieces === MAX_PIECES)) {
      keepWorst(last, minute);
      last.span = minute.at + MINUTE - last.at;
      if (cut) last.interrupted = true;
    } else {
      points.push({ ...minute, span: MINUTE });
      pieces = sameStep ? pieces + 1 : 1;
    }
  }
  return points;
}

function summarizeMeasure(minutes: MetricsSample[], measure: Measure): MeasureSummary | null {
  let worst: MeasureSummary["worst"] | null = null;
  let sum = 0;
  let count = 0;
  for (const minute of minutes) {
    const value = minute[measure];
    if (value === null) continue;
    sum += value;
    count++;
    if (!worst || (measure === "tps" ? value <= worst.value : value >= worst.value)) worst = { value, at: minute.at };
  }
  return worst && { average: sum / count, worst };
}
