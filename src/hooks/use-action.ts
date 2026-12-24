import { useEffect, useState } from "react";
import type { ActionName, ActionParams } from "../../agent/actions.ts";
import { sendAction } from "@/lib/send-action";

const ERROR_MS = 10_000;

/**
 * Pide acciones de a una. `moment` identifica lo que informa el agente: después de un pedido
 * hay que esperar a que cambie, y así un segundo clic no lo manda de nuevo.
 */
export function useAction(moment: string) {
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = sentAt === moment;

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), ERROR_MS);
    return () => clearTimeout(timer);
  }, [error]);

  const send = async <A extends ActionName>(action: A, params: ActionParams<A>) => {
    if (busy) return;
    setSentAt(moment);
    setError(null);
    try {
      await sendAction(action, params);
    } catch (reason) {
      setSentAt(null);
      setError((reason as Error).message);
    }
  };
  return { send, busy, error };
}
