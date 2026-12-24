import type { ActivityItem, MetricsSample } from "./minecraft-server.ts";

/** Lo que cuenta como reciente: la última hora. */
export const RECENT_MS = 60 * 60 * 1000;
/** Las muestras llegan mucho más seguido de lo que hace falta para dibujar una hora. */
export const KEEP_EVERY_MS = 30 * 1000;
const ACTIVITY_ITEMS = 50;

/** Suma una muestra a las de la última hora. Guarda una cada tanto, y siempre la más nueva. */
export function addSample(samples: MetricsSample[], sample: MetricsSample): MetricsSample[] {
  const recent = samples.filter(({ at }) => at > sample.at - RECENT_MS);
  const lastKept = recent.at(-2);
  if (lastKept && sample.at - lastKept.at < KEEP_EVERY_MS) recent.pop();
  return [...recent, sample];
}

export function addActivity(activity: ActivityItem[], latest: ActivityItem): ActivityItem[] {
  return [...activity, latest].slice(-ACTIVITY_ITEMS);
}
