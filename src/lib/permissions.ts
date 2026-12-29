import type { ActionName } from "../../agent/actions.ts";
import { powerCommand } from "../../agent/console-command.ts";
import type { Server } from "./servers.ts";

/** Lo que una cuenta puede ver de un server. El Inicio, el historial de tramposos y la bitácora los ven todos los que entran. */
export const SEES = { players: "Jugadores", charts: "Gráficos", console: "Consola" };
/** Lo que puede hacer. */
export const DOES = { power: "Prender y apagar", moderate: "Manejar jugadores", commands: "Mandar comandos" };
export type Permission = keyof typeof SEES | keyof typeof DOES;
export type Permissions = Record<Permission, boolean>;
export const NOTHING: Permissions = { players: false, charts: false, console: false, power: false, moderate: false, commands: false };
/** Lo que incluye cada uno: sin eso no serviría. */
export const INCLUDES: Partial<Record<Permission, Permission>> = { moderate: "players", commands: "console" };

/** El permiso que pide cada acción, o null si alcanza con entrar al server. La que no está acá la puede pedir solo el dueño. */
const NEEDS = new Map<string, Permission | null>([
  ["server.status", null], ["activity.list", null], ["activity.page", null], ["activity.players", null], ["cheats.list", null], ["cheats.page", null], ["cheats.players", null], ["metrics.recent", null],
  ["metrics.history", "charts"], ["players.list", "players"], ["whitelist.get", "players"], ["console.history", "console"],
  ["server.start", "power"], ["server.stop", "power"], ["server.restart", "power"],
  ["players.kick", "moderate"], ["players.ban", "moderate"], ["players.unban", "moderate"],
  ["whitelist.enable", "moderate"], ["whitelist.disable", "moderate"], ["whitelist.add", "moderate"], ["whitelist.remove", "moderate"], ["console.send", "commands"],
] satisfies [ActionName, Permission | null][]);

/** Por qué quien entró a este server no puede pedir eso, o null si puede. */
export function whyNotAsk(server: Server, action: string, params: unknown): string | null {
  if (server.role === "owner") return null;
  const needs = NEEDS.get(action);
  if (needs === undefined || (needs !== null && !server.can[needs])) return "No tenés permiso para eso en este server.";
  if (asksForCommands(params) && !server.can.console) return "Los comandos los ve solo quien puede ver la consola.";
  return action === "console.send" && isPowerCommand(params) && !server.can.power ? "Para apagar o reiniciar hace falta también el permiso de prender y apagar." : null;
}

const isPowerCommand = (params: unknown) => {
  const command = (params as { command?: unknown } | null)?.command;
  return typeof command === "string" && powerCommand(command) !== null;
};

/** Los de la bitácora. Si no se los pide, el agente no los manda. */
const asksForCommands = (params: unknown) => Boolean((params as { commands?: unknown } | null)?.commands);

/** Si puede cambiar algo. */
export const canChange = ({ can }: Server) => (Object.keys(DOES) as Permission[]).some((key) => can[key]);

/** Qué puede esta cuenta en el server, para darse cuenta de si cambió. */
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
