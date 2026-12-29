import type { Page } from "../../agent/pages.ts";
import { isSeenName } from "../../agent/params.ts";
import { formatDayName } from "./format.ts";

/** Lo que se eligió ver. */
export interface LogFilters<K extends string = string> {
  player?: string;
  kind?: K;
}

/** Un renglón, en palabras. */
export interface LogEntry {
  id: number;
  at: number;
  /** Quién lo hizo. Si falta, es algo del server. */
  player?: string;
  text: string;
  /** Lo que no entra en el renglón. Se ve al pedirlo. */
  detail?: string;
}

/** Algo que se lee por día y desde lo último hacia atrás, como la bitácora. */
export interface Log<Item, K extends string> {
  /** Cómo se lo nombra en una frase. */
  name: string;
  /** Lo que esta cuenta puede elegir ver: cómo se escribe en la dirección de la página y en su botón. */
  kinds: { [key in K]?: { word: string; label: string } };
  /** Le piden al agente una página, y los jugadores que aparecen. */
  page: (query: LogFilters<K> & { before?: number }) => Promise<Page<Item>>;
  players: () => Promise<string[]>;
  matches: (item: Item, filters: LogFilters<K>) => boolean;
  /** Con lo más nuevo primero. */
  describe: (items: Item[]) => LogEntry[];
  /** Lo que se dice si no hay nada, y al llegar al final. */
  empty: string;
  end: string;
}

/** Los renglones de cada día, según la zona horaria de quien mira. */
export const groupByDay = (entries: LogEntry[], now: number) => [...Map.groupBy(entries, ({ at }) => formatDayName(at, now))];

type Kinds<K extends string> = Pick<Log<never, K>, "kinds">;

/** `search` es la parte de la dirección que empieza con `?`. Lo que no se entiende no filtra. */
export function readFilters<K extends string>({ kinds }: Kinds<K>, search: string): LogFilters<K> {
  const params = new URLSearchParams(search);
  const player = params.get("jugador");
  const kind = (Object.keys(kinds) as K[]).find((key) => kinds[key]!.word === params.get("ver"));
  return { ...(isSeenName(player) && { player }), ...(kind && { kind }) };
}

/** Lo que va después de la dirección de la pantalla. */
export function filtersSearch<K extends string>({ kinds }: Kinds<K>, { player, kind }: LogFilters<K>): string {
  const params = new URLSearchParams();
  if (player) params.set("jugador", player);
  if (kind) params.set("ver", kinds[kind]!.word);
  const query = params.toString();
  return query && `?${query}`;
}

/**
 * Suma a lo leído lo que fue pasando después. `recent` es lo último que pasó, sin filtrar. null si en el medio falta algo,
 * como después de un corte largo: hay que leer de nuevo. Se sabe porque lo último que se leyó ya no está entre lo reciente.
 */
export function addRecent<Item extends { id: number }, P extends Page<Item>>(read: P, recent: Item[], matches: (item: Item) => boolean): P | null {
  const fresh = recent.filter(({ id }) => id > read.newest);
  if (fresh.length === 0) return read;
  if (read.newest > 0 && fresh.length === recent.length) return null;
  return { ...read, newest: fresh.at(-1)!.id, items: [...read.items, ...fresh.filter(matches)] };
}
