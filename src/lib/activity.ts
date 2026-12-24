import type { ActivityItem, ActivityKind } from "../../agent/minecraft-server.ts";

const TEXTS: Record<ActivityKind, string> = {
  join: "Entró",
  leave: "Salió",
  started: "Se prendió",
  stopped: "Se apagó",
  crashed: "Se cayó",
  start_failed: "No logró arrancar",
  stop_stuck: "El apagado no terminó",
  stop_forced: "Se cortó a la fuerza",
  not_responding: "Dejó de contestar",
};
const BACK_FROM_CRASH = "Se cayó y volvió a prender";

export interface ActivityEntry {
  id: number;
  at: number;
  text: string;
}

/** La actividad en palabras, con lo más nuevo primero. Una caída y el arranque que le sigue son una sola cosa. */
export function describeActivity(activity: ActivityItem[]): ActivityEntry[] {
  const entries: ActivityEntry[] = [];
  let previous: ActivityKind | undefined;
  for (const { id, at, kind, player } of activity) {
    if (kind === "started" && previous === "crashed") entries[0]!.text = BACK_FROM_CRASH;
    else entries.unshift({ id, at, text: player ? `${TEXTS[kind]} ${player}` : TEXTS[kind] });
    previous = kind;
  }
  return entries;
}
