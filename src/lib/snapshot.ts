import type { ActionName } from "../../agent/actions.ts";
import type { Snapshot } from "./live.ts";
import { askAgent } from "./agent.ts";

/** Qué se le pide al agente para armar cada parte de la foto. */
export const SNAPSHOT_REQUESTS: { [K in keyof Snapshot]: { action: ActionName; params?: object } } = {
  status: { action: "server.status" },
  players: { action: "players.list" },
  console: { action: "console.history" },
  activity: { action: "activity.list" },
  metrics: { action: "metrics.history", params: { range: "1h" } },
  whitelist: { action: "whitelist.get" },
};
export const SNAPSHOT_KEYS = Object.keys(SNAPSHOT_REQUESTS) as (keyof Snapshot)[];

/** La foto con la que se arma la página, o null si el agente no contesta. */
export async function takeSnapshot(): Promise<Snapshot | null> {
  try {
    const parts = await Promise.all(
      SNAPSHOT_KEYS.map(async (key) => {
        // El registro es largo y llega enseguida con los datos en vivo: no hace falta mandarlo dos veces.
        if (key === "console") return [key, []];
        const { action, params = {} } = SNAPSHOT_REQUESTS[key];
        return [key, await askAgent(action, params as never)];
      }),
    );
    return Object.fromEntries(parts) as Snapshot;
  } catch {
    return null;
  }
}
