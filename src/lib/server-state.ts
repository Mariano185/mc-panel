import type { ServerState, ServerStatus } from "../../agent/minecraft-server.ts";

export const STATE_NAMES: Record<ServerState, string> = {
  running: "Prendido",
  stopped: "Apagado",
  starting: "Prendiendo…",
  stopping: "Guardando el mundo…",
  problem: "Con problemas",
};

/** Cómo está, en una línea. null es que el agente no contesta. */
export function summary(status: ServerStatus | null): string {
  if (!status) return "No se sabe cómo está: el agente no responde.";
  const { state, playersOnline } = status;
  if (state !== "running") return STATE_NAMES[state];
  return `${STATE_NAMES[state]}, ${playersOnline === 0 ? "sin nadie jugando" : `${playersOnline} jugando`}`;
}
