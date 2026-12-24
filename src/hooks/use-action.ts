import { useEffect, useState } from "react";
import type { ActionName, ActionParams } from "../../agent/actions.ts";
import { sendAction } from "@/lib/send-action";

const ERROR_MS = 10_000;

/**
 * Pide acciones de a una. `moment` identifica lo que informa el agente: después de un pedido
 * hay que esperar a que cambie, y así un segundo clic no lo manda de nuevo.
 */
export function useAction(moment: string) {
  const [sentDuring, setSentDuring] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = sentDuring === moment;

  // Si lo que informa el agente cambió, el pedido ya tuvo efecto y el motivo de antes ya no vale. Hay que olvidar
  // el pedido: si no, cuando lo informado vuelve a ser lo de antes (lo deshicieron desde otro lado), parecería en curso.
  useEffect(() => {
    setSentDuring(null);
    setError(null);
  }, [moment]);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), ERROR_MS);
    return () => clearTimeout(timer);
  }, [error]);

  /** true si el agente lo hizo. */
  const send = async <A extends ActionName>(action: A, params: ActionParams<A>): Promise<boolean> => {
    if (busy) return false;
    setSentDuring(moment);
    setError(null);
    try {
      await sendAction(action, params);
      return true;
    } catch (reason) {
      setSentDuring(null);
      setError((reason as Error).message);
      return false;
    }
  };
  return { send, busy, error };
}
