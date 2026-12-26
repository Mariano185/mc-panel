import type { ActionName } from "../../agent/actions.ts";
import type { Snapshot } from "./live.ts";
import { askAgent } from "./agent.ts";
import type { Server } from "./servers.ts";
import { visibleSnapshot } from "./visible.ts";

/** Qué se le pide al agente para armar cada parte de la foto. */
export const SNAPSHOT_REQUESTS: { [K in keyof Snapshot]: { action: ActionName; params?: object } } = {
  status: { action: "server.status" },
  players: { action: "players.list" },
  console: { action: "console.history" },
  activity: { action: "activity.list" },
  cheats: { action: "cheats.list" },
  metrics: { action: "metrics.recent" },
  whitelist: { action: "whitelist.get" },
};
export const SNAPSHOT_KEYS = Object.keys(SNAPSHOT_REQUESTS) as (keyof Snapshot)[];

/** La foto con la que se arma la página, con lo que puede ver esta cuenta, o null si el agente no contesta. */
export async function takeSnapshot(server: Server): Promise<Snapshot | null> {
  try {
    const parts = await Promise.all(
      SNAPSHOT_KEYS.map(async (key) => {
        // El registro es largo y llega enseguida con los datos en vivo: no hace falta mandarlo dos veces.
        if (key === "console") return [key, []];
        const { action, params = {} } = SNAPSHOT_REQUESTS[key];
        return [key, await askAgent(action, params as never)];
      }),
    );
    return visibleSnapshot(server, Object.fromEntries(parts) as Snapshot);
  } catch {
    return null;
  }
}
