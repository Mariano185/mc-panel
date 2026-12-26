import { useEffect, useState } from "react";
import type { ActivityItem, ActivityPage, ServerStatus } from "../../agent/minecraft-server.ts";
import { type ActivityFilters, type ActivityLog, addRecent, filtersSearch } from "@/lib/activity";
import { sendAction } from "@/lib/send-action";

/** `filters` son los que se usaron, o null si hay que leer de nuevo. */
type Log = ActivityLog & { filters: string | null };

/**
 * Lo que se va leyendo de la bitácora con unos filtros, desde lo último hacia atrás. `recent` es lo que va pasando, y se
 * suma solo. Al cambiar los filtros se empieza de
 * nuevo: mientras tanto queda lo de antes, con `loading`. Si no se pudo, se vuelve a probar cuando cambia el estado, como al
 * volver de un corte. `initial` es lo que vino con la página.
 */
export function useActivityLog(filters: ActivityFilters, status: ServerStatus, recent: ActivityItem[] | undefined, initial: ActivityPage | null) {
  const wanted = filtersSearch(filters);
  const [log, setLog] = useState<Log | null>(initial && { ...initial, filters: wanted, newest: null });
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loading = log?.filters !== wanted;

  useEffect(() => {
    if (!loading) return setError(null);
    // Si mientras tanto se elige otra cosa, esta respuesta ya no sirve.
    let current = true;
    sendAction("activity.page", filters).then(
      (page) => current && setLog({ ...page, filters: wanted, newest: null }),
      (reason: Error) => current && setError(reason.message),
    );
    return () => void (current = false);
  }, [wanted, loading, status]);

  useEffect(() => {
    if (recent && !loading) setLog(addRecent(log, recent, filters) ?? { ...log, filters: null });
  }, [log, recent, loading]);

  const loadOlder = async () => {
    if (loading || loadingOlder) return;
    setLoadingOlder(true);
    setError(null);
    try {
      const { items, more } = await sendAction("activity.page", { ...filters, before: log.items[0]?.id });
      setLog((current) => (current?.filters === wanted ? { ...current, items: [...items, ...current.items], more } : current));
    } catch (reason) {
      setError((reason as Error).message);
    }
    setLoadingOlder(false);
  };
  return { log: loading && error ? null : log, loading, loadingOlder, error, loadOlder };
}
