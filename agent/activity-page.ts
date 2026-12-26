import type { ActivityItem, ActivityPage, ActivityQuery } from "./minecraft-server.ts";

/** Lo que entra en una página de la bitácora. */
const PAGE_ITEMS = 50;

/** Arma la página pedida. `newestFirst` se recorre solo hasta donde hace falta. */
export function activityPage(newestFirst: Iterable<ActivityItem>, { before = Infinity }: ActivityQuery): ActivityPage {
  const items: ActivityItem[] = [];
  for (const item of newestFirst) {
    if (item.id >= before) continue;
    if (items.length === PAGE_ITEMS) return { items: items.reverse(), more: true };
    items.push(item);
  }
  return { items: items.reverse(), more: false };
}
