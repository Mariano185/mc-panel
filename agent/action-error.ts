import type { ServerState } from "./minecraft-server.ts";

export type ActionErrorCode =
  | "invalid_request"
  | "unknown_action"
  | "read_only"
  | "invalid_params"
  | "invalid_state"
  | "needs_confirmation"
  | "not_found"
  | "internal";

/** Un error que se le puede mostrar a la persona que usa el panel. */
export class ActionError extends Error {
  readonly code: ActionErrorCode;

  constructor(code: ActionErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** Por qué no se puede hacer algo, según cómo está el server. */
export const STATE_REASONS: Record<ServerState, string> = {
  running: "El server ya está prendido.",
  starting: "El server todavía está prendiendo.",
  stopping: "El server está guardando el mundo.",
  stopped: "El server está apagado.",
  problem: "El server tiene problemas: así no se puede.",
};

/** Casi todo lo que se le pide a un server necesita que esté prendido. */
export function requireRunning(state: ServerState) {
  if (state !== "running") throw new ActionError("invalid_state", STATE_REASONS[state]);
}
