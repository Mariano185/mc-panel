import type { ServerStatus } from "../../agent/minecraft-server.ts";
import { inBubble } from "./bubbles.ts";
import type { LiveEvent, Snapshot } from "./live.ts";
import type { Server } from "./servers.ts";

/*
 * Lo que sale del panel hacia el navegador de quien entró a un server. El agente no sabe de cuentas: contesta todo,
 * y lo que esa cuenta no puede ver se saca acá.
 */

/** Para quien no es el dueño, el server es de solo lectura. */
export const visibleStatus = (server: Server, status: ServerStatus): ServerStatus => ({ ...status, readOnly: status.readOnly || server.role !== "owner" });

export function visibleSnapshot(server: Server, snapshot: Snapshot): Snapshot {
  const { status, console: lines } = snapshot;
  return {
    ...snapshot,
    status: visibleStatus(server, status),
    console: server.sees.console ? lines : lines.filter((line) => inBubble(line, status.now)),
  };
}

/** null si no lo puede ver. */
export function visibleEvent(server: Server, event: LiveEvent): LiveEvent | null {
  if (event.type === "snapshot") return { ...event, snapshot: visibleSnapshot(server, event.snapshot) };
  if (event.type === "status") return { ...event, status: visibleStatus(server, event.status) };
  if (event.type === "console" && !server.sees.console && event.line.kind !== "chat") return null;
  return event;
}
