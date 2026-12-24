import type { Snapshot } from "./live.ts";
import { askAgent } from "./agent.ts";

/** La foto con la que se arma la página, o null si el agente no contesta. La consola llega con los datos en vivo. */
export async function takeSnapshot(): Promise<Snapshot | null> {
  try {
    const [status, players, metrics] = await Promise.all([askAgent("server.status", {}), askAgent("players.list", {}), askAgent("metrics.history", { range: "1h" })]);
    return { status, players, metrics, console: [] };
  } catch {
    return null;
  }
}
