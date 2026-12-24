const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Una duración con las dos unidades que importan: "12 s", "4 h 56 min", "2 días 3 h". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < MINUTE) return `${seconds} s`;
  if (seconds < HOUR) return `${Math.floor(seconds / MINUTE)} min`;
  const days = Math.floor(seconds / DAY);
  const hours = Math.floor((seconds % DAY) / HOUR);
  const minutes = Math.floor((seconds % HOUR) / MINUTE);
  const [main, rest] = days > 0 ? [days === 1 ? "1 día" : `${days} días`, hours && `${hours} h`] : [`${hours} h`, minutes && `${minutes} min`];
  return rest ? `${main} ${rest}` : main;
}
