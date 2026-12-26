import type { ActivityItem, ActivityPage, ActivityQuery } from "./minecraft-server.ts";
import { nameKey, sameName } from "./params.ts";

/** Lo que entra en una página de la bitácora. */
const PAGE_ITEMS = 50;

/** Si algo que pasó entra en lo que se está mirando. */
export function matchesActivity(item: ActivityItem, { player, about }: Pick<ActivityQuery, "player" | "about">): boolean {
  if (player !== undefined && (item.player === undefined || !sameName(item.player, player))) return false;
  return about === undefined || (about === "players") === (item.player !== undefined);
}

/** Arma la página pedida. `newestFirst` se recorre solo hasta donde hace falta. */
export function activityPage(newestFirst: Iterable<ActivityItem>, { before = Infinity, ...filters }: ActivityQuery): ActivityPage {
  const items: ActivityItem[] = [];
  for (const item of newestFirst) {
    if (item.id >= before || !matchesActivity(item, filters)) continue;
    if (items.length === PAGE_ITEMS) return { items: items.reverse(), more: true };
    items.push(item);
  }
  return { items: items.reverse(), more: false };
}

/** Los nombres que aparecen, por orden alfabético. Si uno está escrito de dos maneras, queda la última. */
export function activityPlayers(newestFirst: Iterable<ActivityItem>): string[] {
  const names = new Map<string, string>();
  for (const { player } of newestFirst) if (player !== undefined && !names.has(nameKey(player))) names.set(nameKey(player), player);
  return [...names.keys()].sort().map((key) => names.get(key)!);
}
