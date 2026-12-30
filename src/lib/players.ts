import { IP_PROBLEMS, type Player, type ServerState, type ServerStatus } from "../../agent/minecraft-server.ts";
import { formatDuration } from "./format.ts";

/** Cómo se pueden ordenar. "Estado" es el orden de entrada. */
export const PLAYER_ORDERS = {
  status: "Estado",
  name: "Nombre",
  played: "Tiempo jugado",
  deaths: "Muertes",
} as const;
export type PlayerOrder = keyof typeof PLAYER_ORDERS;

export const PLAYER_FILTERS = {
  all: "Todos",
  online: "Conectados",
  offline: "Desconectados",
  banned: "Baneados",
} as const;
export type PlayerFilter = keyof typeof PLAYER_FILTERS;

/** Cómo se está mirando la lista. Todo menos la búsqueda va en la dirección de la página, para poder recargar o volver atrás. */
export interface PlayersView {
  /** El elegido para ver su detalle. */
  player: string | null;
  order: PlayerOrder;
  filter: PlayerFilter;
  search: string;
}
/** Lo que va en la dirección. La búsqueda no va: se escribe de nuevo. */
export type PlayersAddress = Omit<PlayersView, "search">;
/** Lo que decide quiénes se ven y en qué orden. */
type ListView = Omit<PlayersView, "player">;

const STATUS_RANK: Record<Player["status"], number> = { online: 0, offline: 1, banned: 2 };

/**
 * Conectados primero, del que juega hace más al que acaba de entrar, como en el Inicio: así el que entra va al final y no corre al resto.
 * Después los desconectados y los baneados, de lo más reciente a lo más viejo.
 */
function byStatus(a: Player, b: Player): number {
  const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
  if (rank !== 0) return rank;
  return a.status === "online" ? a.since - b.since : b.since - a.since;
}

const byName = new Intl.Collator("es", { sensitivity: "base", numeric: true }).compare;

/** Lo que no decide el orden elegido lo decide el de entrada, y si no, el nombre: así nada salta de lugar entre un dibujo y otro. */
const COMPARE: Record<PlayerOrder, (a: Player, b: Player) => number> = {
  status: (a, b) => byStatus(a, b) || byName(a.name, b.name),
  name: (a, b) => byName(a.name, b.name),
  played: (a, b) => b.playedMinutes - a.playedMinutes || COMPARE.status(a, b),
  deaths: (a, b) => b.deaths - a.deaths || COMPARE.status(a, b),
};

/** Para buscar sin que importen las mayúsculas ni las tildes. */
function comparable(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
}

/** Los que se ven con un orden, un filtro y una búsqueda. */
export function visiblePlayers(players: Player[], { order, filter, search }: ListView): Player[] {
  const wanted = comparable(search.trim());
  return players
    .filter(({ name, status }) => (filter === "all" || status === filter) && comparable(name).includes(wanted))
    .sort(COMPARE[order]);
}

const NOBODY: Record<Exclude<PlayerFilter, "all">, string> = {
  online: "No hay jugadores conectados.",
  offline: "No hay jugadores desconectados.",
  banned: "No hay jugadores baneados.",
};

/** Por qué no se ve a nadie. No repite lo buscado, para que un lector de pantalla no lo vuelva a anunciar con cada tecla. */
export function emptyMessage(players: Player[], view: ListView): string {
  if (players.length === 0) return "Todavía no hay jugadores para mostrar.";
  if (view.search.trim() === "") return view.filter === "all" ? "" : NOBODY[view.filter];
  return visiblePlayers(players, { ...view, filter: "all" }).length > 0
    ? "Hay jugadores que coinciden, pero este filtro los oculta."
    : "Ningún jugador coincide con la búsqueda.";
}

/** Si hay conectados que no se sabe quiénes son: en la lista no se los puede distinguir de los que no están. `count` es cuántos. */
export function unnamedWarning(count: number): string | null {
  if (count === 0) return null;
  return count === 1
    ? "Hay 1 conectado que no se sabe quién es: en la lista puede figurar como desconectado."
    : `Hay ${count} conectados que no se sabe quiénes son: en la lista pueden figurar como desconectados.`;
}

const DEFAULT_ADDRESS: PlayersAddress = { player: null, order: "status", filter: "all" };
/** Cómo se escriben en la dirección: es lo que se ve arriba en el navegador. */
const ORDER_WORDS: Record<PlayerOrder, string> = { status: "estado", name: "nombre", played: "tiempo", deaths: "muertes" };
const FILTER_WORDS: Record<PlayerFilter, string> = { all: "todos", online: "conectados", offline: "desconectados", banned: "baneados" };

const fromWord = <T extends string>(words: Record<T, string>, word: string | null, fallback: T): T =>
  (Object.keys(words) as T[]).find((key) => words[key] === word) ?? fallback;

/** `search` es la parte de la dirección que empieza con `?`. */
export function readAddress(search: string): PlayersAddress {
  const params = new URLSearchParams(search);
  return {
    player: params.get("jugador") || null,
    order: fromWord(ORDER_WORDS, params.get("orden"), DEFAULT_ADDRESS.order),
    filter: fromWord(FILTER_WORDS, params.get("filtro"), DEFAULT_ADDRESS.filter),
  };
}

/** Lo que va después de la dirección de la pantalla de jugadores. Lo que no se dice queda como de entrada. */
export function playersSearch(address: Partial<PlayersAddress>): string {
  const { player, order, filter } = { ...DEFAULT_ADDRESS, ...address };
  const params = new URLSearchParams();
  if (player) params.set("jugador", player);
  if (order !== DEFAULT_ADDRESS.order) params.set("orden", ORDER_WORDS[order]);
  if (filter !== DEFAULT_ADDRESS.filter) params.set("filtro", FILTER_WORDS[filter]);
  const query = params.toString();
  return query && `?${query}`;
}

const count = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const tenths = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

/** Con punto de miles: "1.312". */
export const formatCount = (value: number) => count.format(value);

/** En horas y minutos, aunque sean muchas: "62 h" se entiende mejor que "2 días 14 h". */
export function formatPlayed(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = Math.floor(minutes % 60);
  if (hours === 0) return `${rest} min`;
  return rest ? `${count.format(hours)} h ${rest} min` : `${count.format(hours)} h`;
}

/** En metros hasta llegar a un kilómetro, y con un decimal hasta los diez. */
function formatDistance(meters: number): string {
  if (Math.round(meters) < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  return `${(km < 10 ? tenths : count).format(km)} km`;
}

/** Los números de un jugador, en el orden en que se muestran. Si no tiene, son ceros. */
export function playerStats({ playedMinutes, deaths, walkedMeters, mobKills }: Player): { label: string; value: string }[] {
  return [
    { label: "Tiempo jugado", value: formatPlayed(playedMinutes) },
    { label: "Muertes", value: formatCount(deaths) },
    { label: "Distancia recorrida", value: formatDistance(walkedMeters) },
    { label: "Criaturas matadas", value: formatCount(mobKills) },
  ];
}

export const STATUS_NAMES: Record<Player["status"], string> = { online: "Conectado", offline: "Desconectado", banned: "Baneado" };

/** Desde cuándo está así: desde que entró, salió o lo banearon. `now` es la hora del agente. */
export const sinceText = ({ since }: Player, now: number) => `hace ${formatDuration(now - since)}`;

/** Cómo está y desde cuándo. `now` es la hora del agente. */
export const statusText = (player: Player, now: number) => `${STATUS_NAMES[player.status]} ${sinceText(player, now)}`;

/** Qué incluye su ban. La IP nunca se muestra: solo si está baneada, y si es por su ban o por otro. null si no tiene nada baneado. */
export function banText({ status, ipBan, ipKnown }: Player): string | null {
  if (status !== "banned") {
    if (ipBan === "own") return "Su IP sigue baneada: no puede entrar.";
    return ipBan === "other" ? "Su IP está baneada por otro ban: no puede entrar." : null;
  }
  if (ipBan === "own") return "El ban también es por IP.";
  if (ipBan === "other") return "Su IP también está baneada, por otro ban.";
  return ipKnown ? "El ban es solo por el nombre." : "El ban es solo por el nombre: no se conoce su IP.";
}

/** Por qué se banea solo el nombre, sin la IP. null si se puede banear también la IP. */
export function whyNameOnly({ ipKnown, ipBan, ipProblem }: Player): string | null {
  if (!ipKnown) return "No se conoce su IP";
  if (ipBan !== null) return "Su IP ya está baneada por otro ban";
  return ipProblem ? IP_PROBLEMS[ipProblem] : null;
}

/** Por qué no se puede echar, banear ni sacar un ban en cada estado del server. Prendido, sí. */
const NO_PLAYER_ACTIONS: Record<Exclude<ServerState, "running">, string> = {
  stopped: "El server está apagado. Tiene que estar prendido para banear o sacar un ban.",
  starting: "El server todavía está prendiendo. Cuando termine, vas a poder banear o sacar un ban.",
  stopping: "El server está guardando el mundo: ahora no se puede banear ni sacar un ban.",
  problem: "El server tiene problemas: ahora no se puede banear ni sacar un ban.",
};

/** Por qué no se puede echar, banear ni sacar un ban ahora, o null si se puede. Van por la consola del server: tiene que estar prendido. */
export function whyNoPlayerActions({ state }: Pick<ServerStatus, "state">): string | null {
  return state === "running" ? null : NO_PLAYER_ACTIONS[state];
}
