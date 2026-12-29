import type { ActivityFilter, ActivityItem, ActivityPage, ActivityQuery } from "./minecraft-server.ts";
import { involved, takePage } from "./pages.ts";
import { sameName } from "./params.ts";
import { LATEST_ITEMS } from "./recent.ts";

/** Cuánto más atrás se busca la caída de un arranque: entre los dos puede haberse anotado la salida de los que jugaban. */
const LOOK_AHEAD = 30;

/** Si es algo que le pasó al server, y no de alguien que entró, salió o hizo algo desde el panel. */
export const isAboutServer = ({ player, by }: ActivityItem) => player === undefined && by === undefined;

/** Lo que hay en cada filtro. Prender o apagar desde el panel está en dos: se busca tanto por el server como por quién lo hizo. */
const FILTERS: Record<ActivityFilter, (item: ActivityItem) => boolean> = {
  players: ({ kind }) => kind === "join" || kind === "leave",
  server: (item) => isAboutServer(item) || item.kind === "start" || item.kind === "stop" || item.kind === "restart",
  panel: ({ by }) => by !== undefined,
  commands: ({ kind }) => kind === "command",
};

/** Si algo que pasó entra en lo que se está mirando. */
export function matchesActivity(item: ActivityItem, { player, kind }: Pick<ActivityQuery, "player" | "kind">): boolean {
  return (player === undefined || involved(item).some((name) => sameName(name, player))) && (kind === undefined || FILTERS[kind](item));
}

/** Lo que se entrega: sin los comandos, salvo que se los pida. */
export const delivered = (items: Iterable<ActivityItem>, commands = false) => Iterator.from(items).filter(({ kind }) => commands || kind !== "command");

/** Lo último que pasó, de lo más viejo a lo más nuevo. */
export const latestActivity = (newestFirst: Iterable<ActivityItem>, commands?: boolean) => delivered(newestFirst, commands).take(LATEST_ITEMS).toArray().reverse();

/** Arma la página pedida. Una caída y el arranque que le sigue no quedan en páginas distintas: se cuentan como una sola cosa. */
export function activityPage(newestFirst: Iterable<ActivityItem>, { before, commands, ...filters }: ActivityQuery): ActivityPage {
  const crashBefore = (items: ActivityItem[], older: ActivityItem[]) => {
    const previous = older.findIndex(isAboutServer);
    return items.findLast(isAboutServer)?.kind === "started" && older[previous]?.kind === "crashed" ? previous + 1 : 0;
  };
  return takePage(delivered(newestFirst, commands), { before, matches: (item) => matchesActivity(item, filters), extra: crashBefore, lookAhead: LOOK_AHEAD });
}
