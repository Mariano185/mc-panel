import { ACTIVITY_ABOUT, type ActivityItem, type ActivityKind, type ActivityPage, type ActivityQuery } from "../../agent/minecraft-server.ts";
import { isPlayerName } from "../../agent/params.ts";
import { isAboutServer, matchesActivity } from "../../agent/activity-page.ts";

/** Lo que se dice de cada cosa. En las de un jugador, va después de su nombre. */
const TEXTS: Record<ActivityKind, string> = {
  join: "entró",
  leave: "salió",
  started: "El server quedó listo",
  stopped: "El server se apagó",
  crashed: "El server se cayó",
  start_failed: "El server no logró arrancar",
  stop_stuck: "El server no terminó de apagarse",
  stop_forced: "El server se cortó a la fuerza",
  not_responding: "El server dejó de contestar",
};
const BACK_FROM_CRASH = "El server se cayó y volvió solo";

export interface ActivityEntry {
  id: number;
  at: number;
  /** Quién entró o salió. */
  player?: string;
  text: string;
}

/** La bitácora en palabras, con lo más nuevo primero. Una caída y el arranque que le sigue son una sola cosa. */
export function describeActivity(activity: ActivityItem[]): ActivityEntry[] {
  const entries: ActivityEntry[] = [];
  /** La caída de la que todavía no volvió. */
  let crash: ActivityEntry | null = null;
  for (const item of activity) {
    const { id, at, kind, player } = item;
    if (kind === "started" && crash) {
      crash.text = BACK_FROM_CRASH;
      crash = null;
      continue;
    }
    const entry = { id, at, text: TEXTS[kind], ...(player && { player }) };
    entries.unshift(entry);
    if (isAboutServer(item)) crash = kind === "crashed" ? entry : null;
  }
  return entries;
}

/** Lo que se eligió ver. */
export type ActivityFilters = Pick<ActivityQuery, "player" | "about">;

/** Cómo se escriben en la dirección: es lo que se ve arriba en el navegador. */
const ABOUT_WORDS = { players: "gente", server: "server" };

/** `search` es la parte de la dirección que empieza con `?`. Lo que no se entiende no filtra. */
export function readFilters(search: string): ActivityFilters {
  const params = new URLSearchParams(search);
  const player = params.get("jugador");
  const about = ACTIVITY_ABOUT.find((key) => ABOUT_WORDS[key] === params.get("ver"));
  return { ...(isPlayerName(player) && { player }), ...(about && { about }) };
}

/** Lo que va después de la dirección de la bitácora. */
export function filtersSearch({ player, about }: ActivityFilters): string {
  const params = new URLSearchParams();
  if (player) params.set("jugador", player);
  if (about) params.set("ver", ABOUT_WORDS[about]);
  const query = params.toString();
  return query && `?${query}`;
}

/** Lo que se lleva leído de la bitácora, de lo más viejo a lo más nuevo. */
export interface ActivityLog extends ActivityPage {
  /** Lo último que se sabe que pasó, entre o no en los filtros. null si todavía no se sabe. */
  newest: number | null;
}

/**
 * Suma lo que va pasando. `recent` es lo último que pasó, sin filtrar. null si entre lo leído y eso falta algo, como después
 * de un corte largo: hay que leer de nuevo.
 */
export function addRecent<L extends ActivityLog>(log: L, recent: ActivityItem[], filters: ActivityFilters): L | null {
  const newest = recent.at(-1)?.id ?? 0;
  if (newest === log.newest) return log;
  if (log.newest !== null && (newest < log.newest || recent[0]!.id > log.newest + 1)) return null;
  const last = log.items.at(-1)?.id ?? 0;
  return { ...log, newest, items: [...log.items, ...recent.filter((item) => item.id > last && matchesActivity(item, filters))] };
}
