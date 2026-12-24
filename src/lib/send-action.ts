import type { ActionName, ActionParams } from "../../agent/actions.ts";

const TIMEOUT_MS = 10_000;

/** Pide una acción desde el navegador. Si no se puede hacer, el error trae el motivo para mostrarlo. */
export async function sendAction<A extends ActionName>(action: A, params: ActionParams<A>): Promise<void> {
  const response = await fetch("/api/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => {
    throw new Error("No se pudo hablar con el panel. Fijate si estás conectado.");
  });
  if (response.ok) return;
  const { error } = await response.json().catch(() => ({}));
  throw new Error(error ?? "El panel no pudo hacerlo. Probá de nuevo.");
}
