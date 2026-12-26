import { useState } from "react";
import type { ActivityPage } from "../../agent/minecraft-server.ts";
import { sendAction } from "@/lib/send-action";

/** Lo que se va leyendo de la bitácora, desde lo último hacia atrás. `initial` es lo que vino con la página. */
export function useActivityLog(initial: ActivityPage) {
  const [log, setLog] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadOlder = async () => {
    setLoading(true);
    setError(null);
    try {
      const { items, more } = await sendAction("activity.page", { before: log.items[0]?.id });
      setLog((current) => ({ items: [...items, ...current.items], more }));
    } catch (reason) {
      setError((reason as Error).message);
    }
    setLoading(false);
  };
  return { log, loading, error, loadOlder };
}
