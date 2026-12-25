import { HISTORY_RANGES, type HistoryRange, type Measure, type UsageHistory, type UsagePoint } from "../../agent/minecraft-server.ts";
import type { Point } from "./chart.ts";
import { formatDay, formatSpan, formatTime } from "./format.ts";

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

export interface ChartLine {
  points: Point[];
  /**
   * Cómo conviene dibujarla para que se vea. "speck" es tan corta que hay que marcarla con un punto, y "alone" es corta y
   * no tiene ninguna otra cerca: ese punto puede ser más grande sin tapar un hueco.
   */
  kind: "line" | "speck" | "alone";
}

export interface ChartDrawing {
  lines: ChartLine[];
  /** Los ratos sin datos. De 0 a 1, de izquierda a derecha. Con `partial`, hay datos pero con cortes en el medio. */
  gaps: { from: number; to: number; partial: boolean }[];
}

/** Del ancho del gráfico, cuánto ocupa lo que no llega a medir ni un par de píxeles, y cuánto un punto que se note. */
const SPECK_WIDTH = 0.004;
const DOT_WIDTH = 0.01;

/**
 * Lo que se dibuja de una medida. La línea pasa por el medio de cada momento, y en un hueco se corta justo donde
 * empieza y sigue justo donde termina. También si lo que falta es solo esa medida.
 */
export function chartDrawing(moments: Moment[], measure: Measure, { from, to, max }: { from: number; to: number; max: number }): ChartDrawing {
  const x = (time: number) => (time - from) / (to - from);
  const lines: Point[][] = [];
  const gaps: ChartDrawing["gaps"] = [];
  let drawing = false;
  moments.forEach((moment, i) => {
    const value = moment.point?.[measure] ?? null;
    const start = x(moment.from);
    const end = x(moment.to);
    if (value === null || moment.point?.interrupted) {
      const partial = value !== null;
      const last = gaps.at(-1);
      if (last?.to === start && last.partial === partial) last.to = end;
      else gaps.push({ from: start, to: end, partial });
    }
    if (value === null) {
      drawing = false;
      return;
    }
    const y = Math.min(value / max, 1);
    // Las puntas llegan hasta el borde del hueco: si no, parecería más grande de lo que fue.
    if (!drawing) lines.push([{ x: start, y }]);
    lines.at(-1)!.push({ x: (start + end) / 2, y });
    const next = moments[i + 1]?.point?.[measure] ?? null;
    if (next === null) lines.at(-1)!.push({ x: end, y });
    drawing = next !== null;
  });
  return {
    lines: lines.map((points, i) => {
      const [start, end] = [points[0]!.x, points.at(-1)!.x];
      const before = lines[i - 1]?.at(-1)!.x ?? -Infinity;
      const after = lines[i + 1]?.[0]!.x ?? Infinity;
      const alone = end - start < DOT_WIDTH && start - before > DOT_WIDTH && after - end > DOT_WIDTH;
      return { points, kind: alone ? "alone" : end - start < SPECK_WIDTH ? "speck" : "line" };
    }),
    gaps,
  };
}

/** Cada medida, en el orden en que se muestra. */
export const MEASURE_TEXTS: Record<Measure, { name: string; title: string; worst: string }> = {
  tps: { name: "TPS", title: "TPS, la velocidad del juego", worst: "Peor momento" },
  memoryMb: { name: "Memoria", title: "Memoria", worst: "Peor momento" },
  cpuPercent: { name: "Procesador", title: "Procesador", worst: "Peor momento" },
  // Que juegue mucha gente no es malo, pero es cuando más se le pide al server.
  players: { name: "Jugadores", title: "Jugadores", worst: "Momento con más gente" },
};

const MB_PER_GB = 1024;
/** Con poca gente, un gráfico hasta el máximo del server sería una línea pegada al piso. */
const FEW_PLAYERS = 4;
const evenAbove = (value: number) => Math.ceil(value / 2) * 2;

/** El valor que llega hasta arriba del gráfico: un número redondo, que también lo es partido al medio. */
export function chartTop(measure: Measure, highest: number, memoryLimitMb: number | null): number {
  if (measure === "tps") return 20;
  if (measure === "cpuPercent") return 100;
  if (measure === "players") return Math.max(FEW_PLAYERS, evenAbove(highest));
  // Los procesos del server pueden usar más que el máximo que se le dio al juego.
  const gb = Math.max(highest, memoryLimitMb ?? 0) / MB_PER_GB;
  return (gb <= 1 ? 1 : evenAbove(gb)) * MB_PER_GB;
}

const { format } = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
const UNITS: Record<Measure, string> = { tps: "", memoryMb: " GB", cpuPercent: " %", players: "" };

/** Un valor con su unidad: "19,8", "2,3 GB", "15 %", "3". */
export const formatMeasure = (measure: Measure, value: number) => format(measure === "memoryMb" ? value / MB_PER_GB : value) + UNITS[measure];

/** De cuándo a cuándo va un momento, y si adentro hubo cortes. `now` es la hora del agente. */
export function momentText({ from, to, point }: Moment, now: number, timeZone?: string): string {
  return formatSpan(from, to, now, timeZone) + (point?.interrupted ? ", con cortes" : "");
}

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

const PATH = "/graficos";
const DEFAULT_RANGE: HistoryRange = "24h";
/** Los períodos, en el orden en que se eligen. */
export const RANGE_NAMES: Record<HistoryRange, string> = { "24h": "24 horas", "7d": "7 días", "30d": "30 días" };

/** El período que dice la dirección de la página. `search` es la parte que empieza con `?`. */
export function readRange(search: string): HistoryRange {
  const wanted = new URLSearchParams(search).get("periodo");
  return HISTORY_RANGES.find((range) => range === wanted) ?? DEFAULT_RANGE;
}

export const historyAddress = (range: HistoryRange) => (range === DEFAULT_RANGE ? PATH : `${PATH}?periodo=${range}`);
