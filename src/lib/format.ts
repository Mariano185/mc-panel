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

/** La hora local, y también el día si no es hoy: "21:05", "1/1 21:05". */
export function formatMoment(at: number, now: number, timeZone?: string): string {
  const day = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "numeric", timeZone });
  const time = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(at);
  return day.format(at) === day.format(now) ? time : `${day.format(at)} ${time}`;
}
