import { isAboutServer, matchesActivity } from "../../agent/activity-page.ts";
import type { ActivityFilter, ActivityItem, ActivityKind } from "../../agent/minecraft-server.ts";
import type { Log, LogEntry } from "./logs.ts";
import { sendAction } from "./send-action.ts";

/** Lo que se dice de cada cosa. En las que hizo alguien, va después de su nombre. */
const TEXTS: Record<ActivityKind, string | ((item: ActivityItem) => string)> = {
  join: "entró",
  leave: "salió",
  started: "El server quedó listo",
  stopped: "El server se apagó",
  crashed: "El server se cayó",
  start_failed: "El server no logró arrancar",
  stop_stuck: "El server no terminó de apagarse",
  stop_forced: "El server se cortó a la fuerza",
  not_responding: "El server dejó de contestar",
  start: "prendió el server",
  stop: "apagó el server",
  restart: "reinició el server",
  kick: ({ player }) => `echó a ${player}`,
  ban: ({ player, withIp }) => `baneó a ${player}${withIp ? " y a su IP" : ""}`,
  unban: ({ player }) => `le sacó el ban a ${player}`,
  whitelist_on: "prendió la lista blanca",
  whitelist_off: "apagó la lista blanca",
  whitelist_add: ({ player }) => `agregó a ${player} a la lista blanca`,
  whitelist_remove: ({ player }) => `sacó a ${player} de la lista blanca`,
  command: ({ command, secret }) => (secret ? `mandó un "${command}". Lo que escribió no se guarda: puede tener una contraseña` : `mandó "${command}"`),
};
const BACK_FROM_CRASH = "El server se cayó y volvió solo";

/** La bitácora en palabras, con lo más nuevo primero. Una caída y el arranque que le sigue son una sola cosa. */
export function describeActivity(activity: ActivityItem[]): LogEntry[] {
  const entries: LogEntry[] = [];
  /** La caída de la que todavía no volvió. */
  let crash: LogEntry | null = null;
  for (const item of activity) {
    const { id, at, kind } = item;
    if (kind === "started" && crash) {
      crash.text = BACK_FROM_CRASH;
      crash = null;
      continue;
    }
    const [text, who] = [TEXTS[kind], item.by ?? item.player];
    const entry: LogEntry = { id, at, text: typeof text === "string" ? text : text(item), ...(who && { player: who }) };
    entries.unshift(entry);
    if (isAboutServer(item)) crash = kind === "crashed" ? entry : null;
  }
  return entries;
}

const KINDS = { players: { word: "gente", label: "Entradas y salidas" }, server: { word: "server", label: "El server" }, panel: { word: "panel", label: "Desde el panel" } };

/** La bitácora que lee esta cuenta. Los comandos son solo para quien ve la consola. */
const activityLog = (commands: boolean): Log<ActivityItem, ActivityFilter> => ({
  name: "la bitácora",
  kinds: { ...KINDS, ...(commands && { commands: { word: "comandos", label: "Comandos" } }) },
  page: (query) => sendAction("activity.page", { ...query, commands }),
  players: () => sendAction("activity.players", { commands }),
  matches: matchesActivity,
  describe: describeActivity,
  empty: "Todavía no pasó nada.",
  end: "Se guardan los últimos 30 días.",
});
export const ACTIVITY_LOG = activityLog(false);
export const ACTIVITY_LOG_WITH_COMMANDS = activityLog(true);
