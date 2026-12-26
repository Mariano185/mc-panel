import type { ActivityItem, ActivityKind } from "../../agent/minecraft-server.ts";
import { isAboutServer } from "../../agent/activity-page.ts";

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
