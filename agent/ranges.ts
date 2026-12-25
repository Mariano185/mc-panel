import type { HistoryRange } from "./minecraft-server.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Cuánto tiempo abarca cada período de los gráficos. */
export const RANGE_LENGTH: Record<HistoryRange, number> = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY };
/** Cuánto resume como máximo cada punto de un período: con más puntos, el gráfico no se vería mejor. */
export const RANGE_STEP: Record<HistoryRange, number> = { "24h": 5 * MINUTE, "7d": HOUR, "30d": 4 * HOUR };
