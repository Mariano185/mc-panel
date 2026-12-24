import type { MetricsRange } from "./minecraft-server.ts";
import { KEEP_EVERY_MS, RECENT_MS } from "./recent.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Cuánto tiempo abarca cada período de los gráficos. */
export const RANGE_LENGTH: Record<MetricsRange, number> = { "1h": RECENT_MS, "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY };
/** Cada cuánto hay un punto en cada período: con más, el gráfico no se vería mejor. */
export const RANGE_STEP: Record<MetricsRange, number> = { "1h": KEEP_EVERY_MS, "24h": 5 * MINUTE, "7d": HOUR, "30d": 4 * HOUR };
