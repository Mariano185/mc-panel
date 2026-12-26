const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Una duración con las dos unidades que importan: "12 s", "4 h 56 min", "2 días 3 h". */
export function formatDuration(ms: number): string {
  if (ms < MINUTE) return `${Math.max(0, Math.floor(ms / SECOND))} s`;
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min`;
  const days = Math.floor(ms / DAY);
  const hours = Math.floor((ms % DAY) / HOUR);
  const minutes = Math.floor((ms % HOUR) / MINUTE);
  const [main, rest] = days > 0 ? [days === 1 ? "1 día" : `${days} días`, hours && `${hours} h`] : [`${hours} h`, minutes && `${minutes} min`];
  return rest ? `${main} ${rest}` : main;
}

const { format } = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
/** Un número con un decimal como mucho: "20", "19,8". */
export const formatNumber = (value: number) => format(value);

const DATE_FORMATS = {
  day: { day: "numeric", month: "numeric" },
  weekday: { weekday: "long" },
  date: { day: "numeric", month: "numeric", year: "numeric" },
  year: { year: "numeric" },
  longDay: { day: "numeric", month: "long" },
  time: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  exactTime: { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
/** Crear uno cuesta mucho más que usarlo, y la tabla de los gráficos necesita cientos de horas. */
const formats = new Map<string, Intl.DateTimeFormat>();

function formatDate(at: number, kind: keyof typeof DATE_FORMATS, timeZone?: string): string {
  const key = `${kind} ${timeZone}`;
  let format = formats.get(key);
  if (!format) formats.set(key, (format = new Intl.DateTimeFormat("es-AR", { ...DATE_FORMATS[kind], timeZone })));
  return format.format(at);
}

/** El día local: "1/1". */
export const formatDay = (at: number, timeZone?: string) => formatDate(at, "day", timeZone);
/** El día local con palabras: "Hoy, 26 de diciembre", "Jueves, 24 de diciembre", "Viernes, 26 de diciembre de 2025". */
export function formatDayName(at: number, now: number, timeZone?: string): string {
  const day = formatDate(at, "date", timeZone);
  const weekday = formatDate(at, "weekday", timeZone);
  const name = day === formatDate(now, "date", timeZone) ? "Hoy" : day === formatDate(now - DAY, "date", timeZone) ? "Ayer" : weekday[0]!.toUpperCase() + weekday.slice(1);
  const year = formatDate(at, "year", timeZone);
  return `${name}, ${formatDate(at, "longDay", timeZone)}${year === formatDate(now, "year", timeZone) ? "" : ` de ${year}`}`;
}
/** La hora local: "21:05". */
export const formatTime = (at: number, timeZone?: string) => formatDate(at, "time", timeZone);

/** La hora local con segundos: "21:05:07". */
export const formatExactTime = (at: number, timeZone?: string) => formatDate(at, "exactTime", timeZone);

/** La hora local, y también el día si no es hoy: "21:05", "1/1 21:05". */
export const formatMoment = (at: number, now: number, timeZone?: string) => withDay(formatTime(at, timeZone), at, now, timeZone);
/** Lo mismo con segundos: "21:05:07", "1/1 21:05:07". */
export const formatExactMoment = (at: number, now: number, timeZone?: string) => withDay(formatExactTime(at, timeZone), at, now, timeZone);

function withDay(time: string, at: number, now: number, timeZone?: string): string {
  const day = formatDay(at, timeZone);
  return day === formatDay(now, timeZone) ? time : `${day} ${time}`;
}

/** De cuándo a cuándo, sin repetir el día: "1/1 21:00 a 22:00", "1/1 21:00 a 2/1 08:20". */
export function formatSpan(from: number, to: number, now: number, timeZone?: string): string {
  // La medianoche es el final del día, no el principio del que sigue.
  const sameDay = formatDay(from, timeZone) === formatDay(to - 1, timeZone);
  return `${formatMoment(from, now, timeZone)} a ${sameDay ? "" : `${formatDay(to, timeZone)} `}${formatTime(to, timeZone)}`;
}
