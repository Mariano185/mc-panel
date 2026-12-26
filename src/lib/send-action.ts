import type { ActionName, ActionParams, ActionResult } from "../../agent/actions.ts";
import { serverApi } from "./server-api.ts";

const TIMEOUT_MS = 10_000;

/** Pide una acción desde el navegador y devuelve lo que contesta el agente. Si no se puede hacer, el error trae el motivo para mostrarlo. */
export async function sendAction<A extends ActionName>(action: A, params: ActionParams<A>): Promise<ActionResult<A>> {
  const response = await fetch(`${serverApi()}/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => {
    throw new Error("No se pudo hablar con el panel. Fijate si tenés red.");
  });
  const { data, error } = await response.json().catch(() => ({}));
  if (response.ok) return data;
  throw new Error(error ?? "El panel no pudo hacerlo. Probá de nuevo.");
}
