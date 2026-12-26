import type { ActivityItem, Cheat, ConsoleLine, MetricsSample, Player, ServerEvent, ServerStatus, Whitelist } from "../../agent/minecraft-server.ts";
import { addConsoleLine, addLatest, addSample } from "../../agent/recent.ts";

/** Todo lo que hace falta para dibujar las pantallas en un momento dado. */
export interface Snapshot {
  status: ServerStatus;
  /** Sin permiso para ver Jugadores vienen solo los conectados, y de cada uno solo lo de `PlayerBasics`. */
  players: Player[];
  /** De la línea más vieja a la más nueva. */
  console: ConsoleLine[];
  /** De lo más viejo a lo más nuevo. */
  activity: ActivityItem[];
  /** Las últimas trampas, de la más vieja a la más nueva. */
  cheats: Cheat[];
  /** La última hora, de la muestra más vieja a la más nueva. */
  metrics: MetricsSample[];
  /** null si no se sabe. */
  whitelist: Whitelist | null;
}

export type PlayerBasics = Pick<Player, "name" | "status" | "since" | "creative">;

/** Lo que puede usar el Inicio, que lo ven todos los que entran al server. */
export type HomeSnapshot = Omit<Snapshot, "players"> & { players: PlayerBasics[] };

/** Lo que llega al navegador por `/api/servers/…/events`. */
export type LiveEvent =
  | { type: "snapshot"; snapshot: Snapshot }
  /** Lo primero que llega. Si no es lo mismo que cuando se armó la página, quedó vieja. */
  | { type: "access"; access: string }
  | { type: "agent_down" }
  /** El latido: sirve para darse cuenta de que la conexión sigue viva. */
  | { type: "ping" }
  | ServerEvent;

export interface Live {
  connection: "connecting" | "live" | "agent_down" | "panel_down" | "too_many_tabs";
  /** Lo último que se supo. Se conserva durante un corte; null si todavía no llegó nada. */
  snapshot: Snapshot | null;
}

export function applyEvent(live: Live, event: LiveEvent): Live {
  if (event.type === "snapshot") return { connection: "live", snapshot: event.snapshot };
  if (event.type === "agent_down") return { ...live, connection: "agent_down" };
  if (event.type === "ping" || event.type === "access" || !live.snapshot) return live;
  return { ...live, snapshot: applyChange(live.snapshot, event) };
}

function applyChange(snapshot: Snapshot, event: ServerEvent): Snapshot {
  switch (event.type) {
    case "status":
      return { ...snapshot, status: event.status };
    case "players":
      return { ...snapshot, players: event.players };
    case "console":
      return { ...snapshot, console: addConsoleLine(snapshot.console, event.line) };
    case "metrics":
      return { ...snapshot, metrics: addSample(snapshot.metrics, event.sample) };
    case "activity":
      return { ...snapshot, activity: addLatest(snapshot.activity, event.item) };
    case "cheat":
      return { ...snapshot, cheats: addLatest(snapshot.cheats, event.item) };
    case "whitelist":
      return { ...snapshot, whitelist: event.whitelist };
  }
}
