import { HISTORY_RANGES, type HistoryRange, type Measure, type UsageHistory, type UsagePoint } from "../../agent/minecraft-server.ts";
import { isWorse } from "../../agent/usage-history.ts";
import { FEW_PLAYERS, MB_PER_GB, type Point } from "./chart.ts";
import { formatDay, formatNumber, formatTime } from "./format.ts";

const MINUTE = 60_000;
/** El agente guarda cada minuto cuando termina: en las puntas del período puede faltar alguno sin que sea un hueco. */
const EDGE = 2 * MINUTE;

/** Lo que se puede señalar en los gráficos, y cada renglón de la tabla: un tramo con sus valores, o un hueco. */
export interface Moment {
  from: number;
  to: number;
  /** null si es un hueco. */
  point: UsagePoint | null;
}

/** Los momentos del período, en orden y sin dejar nada afuera. Ninguno si no hay datos. */
export function historyMoments({ points, from, to }: Pick<UsageHistory, "points" | "from" | "to">): Moment[] {
  if (points.length === 0) return [];
  const moments: Moment[] = [];
  let end = from;
  for (const point of points) {
    if (point.at - end >= (moments.length === 0 ? EDGE : 1)) moments.push({ from: end, to: point.at, point: null });
    end = Math.min(point.at + point.span, to);
    moments.push({ from: point.at, to: end, point });
  }
  if (to - end >= EDGE) moments.push({ from: end, to, point: null });
  return moments;
}

/** El lugar en la lista del momento que incluye esa hora, o el más cercano. */
export function momentAt(moments: Moment[], time: number): number {
  return Math.max(0, moments.findLastIndex(({ from }) => from <= time));
}

/** Si a una medida le faltan minutos adentro de un punto, porque junta demasiados huecos. */
export const hasHoles = ({ holes }: UsagePoint, measure: Measure) => holes?.includes(measure) ?? false;

/** Lo que se dibuja de una medida. A lo ancho y a lo alto, todo va de 0 a 1. */
export interface ChartDrawing {
  lines: Point[][];
  /** Los ratos demasiado cortos para una línea, y los que tienen huecos adentro. */
  dots: ChartDot[];
  /** Los ratos con huecos: los que no tienen datos y los que los tienen salteados. */
  gaps: { from: number; to: number }[];
}

/** Un rato que se dibuja como un punto, en su peor momento. */
export interface ChartDot extends Point {
  from: number;
  to: number;
  /** No tiene nada cerca: puede ser más grande sin tapar un hueco. */
  alone: boolean;
}

/** Los píxeles que mide un punto. */
export const dotSize = ({ alone }: ChartDot) => (alone ? 6 : 2);

/** Los píxeles que se le suman a un hueco de cada lado, para que se vea por más corto que sea. */
export const GAP_MARGIN = 1;

/** Del ancho del gráfico, lo que hace falta para que se vea una línea entre dos huecos, o un hueco entre dos puntos. */
const DOT_SPACE = 0.01;

/**
 * Lo que se dibuja de una medida. La línea pasa por el medio de cada momento, y en un hueco se corta justo donde
 * empieza y sigue justo donde termina. También si lo que falta es solo esa medida. Nunca pasa por un momento con
 * huecos adentro: ahí queda solo un punto.
 */
export function chartDrawing(moments: Moment[], measure: Measure, { from, to, max }: { from: number; to: number; max: number }): ChartDrawing {
  const x = (time: number) => (time - from) / (to - from);
  const gaps: ChartDrawing["gaps"] = [];
  /** Los momentos seguidos que tienen valor. Los que tienen huecos adentro van solos. */
  const stretches: { from: number; to: number; points: Point[]; holes: boolean }[] = [];
  let current: (typeof stretches)[number] | null = null;
  for (const { from, to, point } of moments) {
    const [start, end] = [x(from), x(to)];
    const value = point?.[measure] ?? null;
    const holes = point !== null && hasHoles(point, measure);
    if (value === null || holes) {
      const last = gaps.at(-1);
      if (last?.to === start) last.to = end;
      else gaps.push({ from: start, to: end });
    }
    if (value === null) {
      current = null;
      continue;
    }
    if (!current || current.holes || holes) stretches.push((current = { from: start, to: end, points: [], holes }));
    current.to = end;
    current.points.push({ x: (start + end) / 2, y: Math.min(value / max, 1) });
  }

  const lines: Point[][] = [];
  const dots: ChartDot[] = [];
  stretches.forEach(({ from, to, points, holes }, i) => {
    if (!holes && to - from >= DOT_SPACE) {
      // Las puntas llegan hasta el borde del hueco: si no, parecería más grande de lo que fue.
      return lines.push([{ x: from, y: points[0]!.y }, ...points, { x: to, y: points.at(-1)!.y }]);
    }
    const worst = points.reduce((worst, point) => (isWorse(measure, point.y, worst.y) ? point : worst));
    const alone = from - (stretches[i - 1]?.to ?? -Infinity) > DOT_SPACE && (stretches[i + 1]?.from ?? Infinity) - to > DOT_SPACE;
    const last = dots.at(-1);
    // Muy juntos parecerían una línea que tapa los huecos del medio: queda el peor.
    if (last && Math.floor(last.x / DOT_SPACE) === Math.floor(worst.x / DOT_SPACE)) {
      if (!isWorse(measure, worst.y, last.y)) return;
      dots.pop();
    }
    dots.push({ ...worst, from, to, alone });
  });
  return { lines, dots, gaps };
}

/**
 * El lugar que se señala con el mouse en `x`. Lo que fue tan corto que se dibuja más ancho, para que se vea, se señala
 * en todo ese ancho. `pixel` es cuánto mide un píxel, del ancho del gráfico.
 */
export function pointedPlace(x: number, pixel: number, { dots, gaps }: ChartDrawing): number {
  if (dots.some(({ from, to }) => x >= from && x < to)) return x;
  const distance = (dot: ChartDot) => Math.abs(dot.x - x);
  const [dot] = dots.filter((dot) => distance(dot) <= (dotSize(dot) / 2) * pixel).sort((a, b) => distance(a) - distance(b));
  if (dot) return dot.x;
  const gap = gaps.find(({ from, to }) => to - from < 2 * GAP_MARGIN * pixel && x >= from - GAP_MARGIN * pixel && x <= to + GAP_MARGIN * pixel);
  return gap ? (gap.from + gap.to) / 2 : x;
}

interface MeasureInfo {
  name: string;
  title: string;
  /** Cómo se llama su peor momento. */
  worst: string;
  /** Un valor con su unidad, que no se separan en dos renglones. */
  format: (value: number) => string;
  /** El valor que llega hasta arriba del gráfico: un número redondo, que también lo es partido al medio. */
  top: (highest: number, memoryLimitMb: number | null) => number;
}

const evenAbove = (value: number) => Math.ceil(value / 2) * 2;

export const WORST_MOMENT = "Peor momento";

export const MEASURE_INFO: Record<Measure, MeasureInfo> = {
  tps: { name: "TPS", title: "TPS, la velocidad del juego", worst: WORST_MOMENT, format: formatNumber, top: () => 20 },
  memoryMb: {
    name: "Memoria",
    title: "Memoria",
    worst: WORST_MOMENT,
    format: (value) => `${formatNumber(value / MB_PER_GB)}\u00a0GB`,
    // Los procesos del server pueden usar más que el máximo que se le dio al juego.
    top: (highest, memoryLimitMb) => {
      const gb = Math.max(highest, memoryLimitMb ?? 0) / MB_PER_GB;
      return (gb <= 1 ? 1 : evenAbove(gb)) * MB_PER_GB;
    },
  },
  cpuPercent: { name: "Procesador", title: "Procesador", worst: WORST_MOMENT, format: (value) => `${formatNumber(value)}\u00a0%`, top: () => 100 },
  players: {
    name: "Jugadores",
    title: "Jugadores",
    // Que juegue mucha gente no es malo, pero es cuando más se le pide al server.
    worst: "Momento con más gente",
    format: formatNumber,
    top: (highest) => Math.max(FEW_PLAYERS, evenAbove(highest)),
  },
};

/** Desde cuándo hay historial, si no alcanza para llenar el período. null si alcanza. */
export function startNotice({ since, from, to }: Pick<UsageHistory, "since" | "from" | "to">, timeZone?: string): string | null {
  if (since === null) return "Todavía no hay historial: el agente guarda una muestra por minuto mientras el server está prendido.";
  if (since - from < EDGE) return null;
  const day = formatDay(since, timeZone);
  return `Hay historial desde ${day === formatDay(to, timeZone) ? "hoy" : `el ${day}`} a las ${formatTime(since, timeZone)}.`;
}

/** Cada cuánto va una hora o un día abajo de los gráficos. */
const TICK_EVERY: Record<HistoryRange, { days: number; hours: number }> = { "24h": { days: 0, hours: 4 }, "7d": { days: 1, hours: 0 }, "30d": { days: 5, hours: 0 } };

/** Las horas redondas, o las medianoches, que van abajo de los gráficos, en la hora local. */
export function timeTicks({ range, from, to }: Pick<UsageHistory, "range" | "from" | "to">): { at: number; label: string }[] {
  const { days, hours } = TICK_EVERY[range];
  const today = new Date(to);
  const ticks: { at: number; label: string }[] = [];
  // Para atrás desde la medianoche que viene, con las cuentas del calendario local: un día en que cambia la hora no dura 24.
  for (let i = 0; ; i++) {
    const at = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (hours ? 1 : 0) - i * days, -i * hours).getTime();
    if (at < from) return ticks.reverse();
    if (at <= to) ticks.push({ at, label: hours ? formatTime(at) : formatDay(at) });
  }
}

const DEFAULT_RANGE: HistoryRange = "24h";
/** Los períodos, en el orden en que se eligen. */
export const RANGE_NAMES: Record<HistoryRange, string> = { "24h": "24 horas", "7d": "7 días", "30d": "30 días" };

/** El período que dice la dirección de la página. `search` es la parte que empieza con `?`. */
export function readRange(search: string): HistoryRange {
  const wanted = new URLSearchParams(search).get("periodo");
  return HISTORY_RANGES.find((range) => range === wanted) ?? DEFAULT_RANGE;
}

/** Lo que va después de la dirección de la pantalla de gráficos. */
export const historySearch = (range: HistoryRange) => (range === DEFAULT_RANGE ? "" : `?periodo=${range}`);
