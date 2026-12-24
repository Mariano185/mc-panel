import { useEffect, useState } from "react";
import type { ServerStatus } from "../../agent/minecraft-server.ts";

/**
 * La hora según el reloj del agente, que puede no coincidir con el del navegador.
 * Se actualiza una vez por segundo.
 */
export function useAgentNow(status: ServerStatus): number {
  const [now, setNow] = useState(status.now);
  useEffect(() => {
    const ahead = status.now - Date.now();
    const update = () => setNow(Date.now() + ahead);
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [status]);
  return now;
}
