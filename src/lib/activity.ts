import type { ActivityItem, ActivityKind } from "../../agent/minecraft-server.ts";
import { isAboutServer } from "../../agent/activity-page.ts";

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
  /** La caída de la que todavía no volvió. */
  let crash: ActivityEntry | null = null;
  for (const item of activity) {
    const { id, at, kind, player } = item;
    if (kind === "started" && crash) {
      crash.text = BACK_FROM_CRASH;
      crash = null;
      continue;
    }
    const entry = { id, at, text: player ? `${TEXTS[kind]} ${player}` : TEXTS[kind] };
    entries.unshift(entry);
    if (isAboutServer(item)) crash = kind === "crashed" ? entry : null;
  }
  return entries;
}
