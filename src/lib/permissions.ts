import type { ActionName } from "../../agent/actions.ts";
import type { Server } from "./servers.ts";

/** Lo que una cuenta puede ver de un server o no. El Inicio lo ven todos los que entran. */
export type Permission = "players" | "charts" | "console";

/** Las acciones que solo miran, y el permiso que piden. Lo que no está acá cambia algo. */
const READS = new Map<string, Permission | null>([
  ["server.status", null], ["activity.list", null], ["metrics.recent", null], ["metrics.history", null],
  ["players.list", "players"], ["whitelist.get", "players"], ["console.history", "console"],
] satisfies [ActionName, Permission | null][]);

/** Si quien entró a este server puede pedir esa acción. Las que cambian algo son solo del dueño. */
export function canAsk(server: Server, action: string): boolean {
  if (server.role === "owner") return true;
  const needs = READS.get(action);
  return needs === null || (needs !== undefined && server.sees[needs]);
}

/** Las pantallas que piden un permiso. */
const SCREENS: Record<string, Permission> = { "/servers/[server]/jugadores": "players", "/servers/[server]/consola": "console" };

export const canOpen = (server: Server, routePattern: string) => !Object.hasOwn(SCREENS, routePattern) || server.sees[SCREENS[routePattern]!];
