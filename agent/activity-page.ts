import type { ActivityItem, ActivityPage, ActivityQuery } from "./minecraft-server.ts";
import { takePage } from "./pages.ts";
import { sameName } from "./params.ts";

/** Cuánto más atrás se busca la caída de un arranque: entre los dos puede haberse anotado la salida de los que jugaban. */
const LOOK_AHEAD = 30;

/** Si es algo que le pasó al server, y no de alguien que entró, salió o hizo algo desde el panel. */
export const isAboutServer = ({ player, by }: ActivityItem) => player === undefined && by === undefined;

/** Si algo que pasó entra en lo que se está mirando. */
export function matchesActivity(item: ActivityItem, { player, kind }: Pick<ActivityQuery, "player" | "kind">): boolean {
  if (player !== undefined && (item.player === undefined || !sameName(item.player, player))) return false;
  return kind === undefined || (kind === "server") === isAboutServer(item);
}

/** Arma la página pedida. Una caída y el arranque que le sigue no quedan en páginas distintas: se cuentan como una sola cosa. */
export function activityPage(newestFirst: Iterable<ActivityItem>, { before, ...filters }: ActivityQuery): ActivityPage {
  const crashBefore = (items: ActivityItem[], older: ActivityItem[]) => {
    const previous = older.findIndex(isAboutServer);
    return items.findLast(isAboutServer)?.kind === "started" && older[previous]?.kind === "crashed" ? previous + 1 : 0;
  };
  return takePage(newestFirst, { before, matches: (item) => matchesActivity(item, filters), extra: crashBefore, lookAhead: LOOK_AHEAD });
}
