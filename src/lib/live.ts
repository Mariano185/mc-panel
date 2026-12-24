import type { ConsoleLine, MetricsSample, Player, ServerEvent, ServerStatus } from "../../agent/minecraft-server.ts";

/** Todo lo que hace falta para dibujar las pantallas en un momento dado. */
export interface Snapshot {
  status: ServerStatus;
  players: Player[];
  /** De la línea más vieja a la más nueva. */
  console: ConsoleLine[];
  /** La última hora, de la muestra más vieja a la más nueva. */
  metrics: MetricsSample[];
}

/** Lo que llega al navegador por `/api/events`. */
export type LiveEvent =
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "agent_down" }
  /** El latido: sirve para darse cuenta de que la conexión sigue viva. */
  | { type: "ping" }
  | ServerEvent;

export interface Live {
  connection: "connecting" | "live" | "agent_down" | "panel_down";
  /** Lo último que se supo. Se conserva durante un corte; null si todavía no llegó nada. */
  snapshot: Snapshot | null;
}

const CONSOLE_LINES = 500;
const HOUR_MS = 60 * 60 * 1000;

export function applyEvent(live: Live, event: LiveEvent): Live {
  if (event.type === "snapshot") return { connection: "live", snapshot: event.snapshot };
  if (event.type === "agent_down") return { ...live, connection: "agent_down" };
  if (event.type === "ping" || !live.snapshot) return live;
  return { ...live, snapshot: applyChange(live.snapshot, event) };
}

function applyChange(snapshot: Snapshot, event: ServerEvent): Snapshot {
  switch (event.type) {
    case "status":
      return { ...snapshot, status: event.status };
    case "players":
      return { ...snapshot, players: event.players };
    case "console":
      return { ...snapshot, console: [...snapshot.console, event.line].slice(-CONSOLE_LINES) };
    case "metrics":
      return { ...snapshot, metrics: [...snapshot.metrics.filter(({ at }) => at > event.sample.at - HOUR_MS), event.sample] };
  }
}
