import type { Player, ServerStatus } from "../../agent/minecraft-server.ts";
import { askAgent } from "./agent.ts";
import { inBubble } from "./bubbles.ts";
import type { LiveEvent, Snapshot } from "./live.ts";
import { canChange } from "./permissions.ts";
import type { Server } from "./servers.ts";

/*
 * Lo que sale del panel hacia el navegador de quien entró a un server. El agente no sabe de cuentas: contesta todo,
 * y lo que esa cuenta no puede ver se saca acá. Los comandos de la bitácora ni se le piden (`snapshot.ts`).
 */

/** Para quien no puede cambiar nada, el server es de solo lectura. */
export const visibleStatus = (server: Server, status: ServerStatus): ServerStatus => ({ ...status, readOnly: status.readOnly || !canChange(server) });

/** El estado con el que se arma una página, o null si el agente no contesta. */
export const statusFor = (server: Server) => askAgent("server.status", {}).then((status) => visibleStatus(server, status), () => null);

/** Sin permiso para ver Jugadores, solo los conectados, desde cuándo y si están en creativo: lo que hace falta para el Inicio. */
const visiblePlayers = (server: Server, players: Player[]) =>
  server.can.players ? players : players.filter(({ status }) => status === "online").map(({ name, status, since, creative }) => ({ name, status, since, ...(creative && { creative }) }) as Player);

export function visibleSnapshot(server: Server, snapshot: Snapshot): Snapshot {
  const { status, players, console: lines, whitelist } = snapshot;
  return {
    ...snapshot,
    status: visibleStatus(server, status),
    console: server.can.console ? lines : lines.filter((line) => inBubble(line, status.now)),
    players: visiblePlayers(server, players),
    whitelist: server.can.players ? whitelist : null,
  };
}

/** null si no lo puede ver. */
export function visibleEvent(server: Server, event: LiveEvent): LiveEvent | null {
  if (event.type === "snapshot") return { ...event, snapshot: visibleSnapshot(server, event.snapshot) };
  if (event.type === "status") return { ...event, status: visibleStatus(server, event.status) };
  if (event.type === "players") return { ...event, players: visiblePlayers(server, event.players) };
  if (event.type === "whitelist" && !server.can.players) return null;
  if (event.type === "activity" && !server.can.console && event.item.kind === "command") return null;
  if (event.type === "console" && !server.can.console && event.line.kind !== "chat") return null;
  return event;
}
