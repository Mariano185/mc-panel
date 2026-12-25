import { useEffect, useState } from "react";
import type { HistoryRange, ServerStatus, UsageHistory } from "../../agent/minecraft-server.ts";
import { sendAction } from "@/lib/send-action";
import { useAgentNow } from "./use-agent-now";

const MINUTE = 60_000;

/**
 * El historial de uso de un período. Se vuelve a pedir al cambiar el período y cuando pasa un minuto, que es cada cuánto
 * se guarda algo nuevo. Si falta, también cuando cambia el estado, como al volver de un corte. `initial` es el que vino
 * con la página.
 */
export function useUsageHistory(range: HistoryRange, status: ServerStatus, initial: UsageHistory | null) {
  const [history, setHistory] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const minute = Math.floor(useAgentNow(status) / MINUTE);
  useEffect(() => {
    if (history?.range === range && Math.floor(history.to / MINUTE) === minute) return setError(null);
    // Si mientras tanto se elige otro período, esta respuesta ya no sirve.
    let wanted = true;
    sendAction("metrics.history", { range }).then(
      (latest) => {
        if (!wanted) return;
        setHistory(latest);
        setError(null);
      },
      (reason: Error) => wanted && setError(reason.message),
    );
    return () => void (wanted = false);
  }, [range, minute, status]);
  return { history, error };
}
