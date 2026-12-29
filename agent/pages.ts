import { nameKey } from "./params.ts";

/** Una parte de algo que se lee desde lo último hacia atrás, como la bitácora. */
export interface Page<T> {
  /** De lo más viejo a lo más nuevo. */
  items: T[];
  /** Si más atrás hay más. */
  more: boolean;
  /** El número de lo último que pasó, entre o no en los filtros: así se sabe desde dónde seguir. 0 si no pasó nada. */
  newest: number;
}

/** Lo que entra en una página. */
const PAGE_ITEMS = 50;

interface PageOptions<T> {
  /** Solo lo anterior al renglón con este número. Si falta, lo último. */
  before?: number;
  matches: (item: T) => boolean;
  /** Cuántos de los que siguen, que se miran hasta `lookAhead`, entran igual en la página. */
  extra?: (items: T[], older: T[]) => number;
  lookAhead?: number;
}

/** Arma una página. `newestFirst` se recorre solo hasta donde hace falta. */
export function takePage<T extends { id: number }>(newestFirst: Iterable<T>, { before = Infinity, matches, extra, lookAhead = 1 }: PageOptions<T>): Page<T> {
  let newest = 0;
  const wanted = (item: T) => {
    newest ||= item.id;
    return item.id < before && matches(item);
  };
  const found = Iterator.from(newestFirst).filter(wanted).take(PAGE_ITEMS + lookAhead).toArray();
  const [items, older] = [found.slice(0, PAGE_ITEMS), found.slice(PAGE_ITEMS)];
  if (extra) items.push(...older.splice(0, extra(items, older)));
  return { items: items.reverse(), more: older.length > 0, newest };
}

/** Algo que hizo un jugador, y a veces a otro. */
export interface Involved {
  player?: string;
  to?: string;
  /** La cuenta que lo hizo desde el panel. */
  by?: string;
}

/** Los que tienen que ver con algo que pasó. */
export const involved = ({ player, to, by }: Involved): string[] => [player, to, by].filter((name) => name !== undefined);

/** Los nombres que aparecen, por orden alfabético. Si uno está escrito de dos maneras, queda la última. */
export function playersIn(newestFirst: Iterable<Involved>): string[] {
  const names = new Map<string, string>();
  for (const item of newestFirst) for (const name of involved(item)) if (!names.has(nameKey(name))) names.set(nameKey(name), name);
  return [...names.keys()].sort().map((key) => names.get(key)!);
}
