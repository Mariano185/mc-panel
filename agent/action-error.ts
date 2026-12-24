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
