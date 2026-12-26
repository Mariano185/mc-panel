import type { ActionName } from "../../agent/actions.ts";
import type { Server } from "./servers.ts";

/** Las acciones que solo miran. Lo que no está acá cambia algo. */
const READS: string[] = ["server.status", "console.history", "players.list", "whitelist.get", "activity.list", "metrics.recent", "metrics.history"] satisfies ActionName[];

/** Si quien entró a este server puede pedir esa acción. Las que cambian algo son solo del dueño. */
export const canAsk = (server: Server, action: string) => server.role === "owner" || READS.includes(action);
