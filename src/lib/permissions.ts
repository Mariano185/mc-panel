import type { ActionName } from "../../agent/actions.ts";
import type { Server } from "./servers.ts";

/** Lo que una cuenta puede ver de un server o no. El Inicio, el historial de tramposos y la bitácora los ven todos los que entran. */
export const SEES = { players: "Jugadores", charts: "Gráficos", console: "Consola" };
export type Permission = keyof typeof SEES;
export type Permissions = Record<Permission, boolean>;

/** Las acciones que solo miran, y el permiso que piden. Lo que no está acá cambia algo. */
const READS = new Map<string, Permission | null>([
  ["server.status", null], ["activity.list", null], ["activity.page", null], ["activity.players", null], ["cheats.list", null], ["cheats.page", null], ["cheats.players", null], ["metrics.recent", null],
  ["metrics.history", "charts"], ["players.list", "players"], ["whitelist.get", "players"], ["console.history", "console"],
] satisfies [ActionName, Permission | null][]);

/** Si quien entró a este server puede pedir esa acción. Las que cambian algo son solo del dueño. */
export function canAsk(server: Server, action: string): boolean {
  if (server.role === "owner") return true;
  const needs = READS.get(action);
  return needs === null || (needs !== undefined && server.can[needs]);
}

/** Qué puede hacer esta cuenta en el server, para darse cuenta de si cambió. */
export const accessTo = ({ role, can }: Server) => [role, ...Object.keys(can).filter((key) => can[key as Permission])].join(" ");

/** Las pantallas de un server, en el orden del menú, y qué piden. */
const SCREENS: { path: string; label: string; needs: Permission | "owner" | null }[] = [
  { path: "", label: "Inicio", needs: null },
  { path: "/tramposos", label: "Tramposos", needs: null },
  { path: "/bitacora", label: "Bitácora", needs: null },
  { path: "/consola", label: "Consola", needs: "console" },
  { path: "/jugadores", label: "Jugadores", needs: "players" },
  { path: "/graficos", label: "Gráficos", needs: "charts" },
  { path: "/miembros", label: "Miembros", needs: "owner" },
];

/** Las que puede abrir esta cuenta. */
export const screensOf = (server: Server) => SCREENS.filter(({ needs }) => needs === null || (needs === "owner" ? server.role === "owner" : server.can[needs]));

/** Si puede abrir esa página o pedido del server. Una pantalla que no esté en la lista no la abre nadie. */
export const canOpen = (server: Server, routePattern: string) =>
  routePattern.startsWith("/api/") || screensOf(server).some(({ path }) => routePattern === `/servers/[server]${path}`);
