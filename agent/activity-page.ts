import type { ActivityItem, ActivityPage, ActivityQuery } from "./minecraft-server.ts";
import { nameKey, sameName } from "./params.ts";

/** Lo que entra en una página de la bitácora. */
const PAGE_ITEMS = 50;
/** Cuánto más atrás se busca la caída de un arranque: entre los dos puede haberse anotado la salida de los que jugaban. */
const LOOK_AHEAD = 30;

/** Si es algo del server, y no de alguien que entró o salió. */
export const isAboutServer = ({ player }: ActivityItem) => player === undefined;

/** Si algo que pasó entra en lo que se está mirando. */
export function matchesActivity(item: ActivityItem, { player, about }: Pick<ActivityQuery, "player" | "about">): boolean {
  if (player !== undefined && (item.player === undefined || !sameName(item.player, player))) return false;
  return about === undefined || (about === "server") === isAboutServer(item);
}

/**
 * Arma la página pedida. `newestFirst` se recorre solo hasta donde hace falta. Una caída y el arranque que le sigue no
 * quedan en páginas distintas: se cuentan como una sola cosa.
 */
export function activityPage(newestFirst: Iterable<ActivityItem>, { before = Infinity, ...filters }: ActivityQuery): ActivityPage {
  let newest = 0;
  const matches = (item: ActivityItem) => {
    newest ||= item.id;
    return item.id < before && matchesActivity(item, filters);
  };
  const wanted = Iterator.from(newestFirst).filter(matches).take(PAGE_ITEMS + LOOK_AHEAD).toArray();
  const [items, older] = [wanted.slice(0, PAGE_ITEMS), wanted.slice(PAGE_ITEMS)];
  if (items.findLast(isAboutServer)?.kind === "started") {
    const previous = older.findIndex(isAboutServer);
    if (older[previous]?.kind === "crashed") items.push(...older.splice(0, previous + 1));
  }
  return { items: items.reverse(), more: older.length > 0, newest };
}

/** Los nombres que aparecen, por orden alfabético. Si uno está escrito de dos maneras, queda la última. */
export function activityPlayers(newestFirst: Iterable<ActivityItem>): string[] {
  const names = new Map<string, string>();
  for (const { player } of newestFirst) if (player !== undefined && !names.has(nameKey(player))) names.set(nameKey(player), player);
  return [...names.keys()].sort().map((key) => names.get(key)!);
}
