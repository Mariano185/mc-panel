import { useEffect, useRef, useState } from "react";
import type { ActivityItem, ActivityPage, ServerStatus } from "../../agent/minecraft-server.ts";
import { type ActivityFilters, addRecent, filtersSearch } from "@/lib/activity";
import { sendAction } from "@/lib/send-action";

/** `filters` son los que se usaron, o null si hay que leer de nuevo. */
type Log = ActivityPage & { filters: string | null };

/**
 * Lo que se va leyendo de la bitácora con unos filtros, desde lo último hacia atrás. `recent` es lo que va pasando, y se
 * suma solo. Al cambiar los filtros se empieza de nuevo: mientras tanto queda lo de antes, con `loading`. Si no se pudo, se
 * vuelve a probar cuando cambia el estado, como al volver de un corte. `initial` es lo que vino con la página.
 */
export function useActivityLog(filters: ActivityFilters, status: ServerStatus, recent: ActivityItem[] | undefined, initial: ActivityPage | null) {
  const wanted = filtersSearch(filters);
  const [log, setLog] = useState<Log | null>(initial && { ...initial, filters: wanted });
  const [error, setError] = useState<string | null>(null);
  /** Lo último que se pidió de más atrás, mientras no llega. */
  const [asked, setAsked] = useState<{ filters: string; before: number | undefined } | null>(null);
  const latest = useRef(log);
  latest.current = log;
  const loading = log?.filters !== wanted;

  useEffect(() => {
    if (!loading) return setError(null);
    // Si mientras tanto se elige otra cosa, esta respuesta ya no sirve.
    let current = true;
    sendAction("activity.page", filters).then(
      (page) => current && setLog({ ...page, filters: wanted }),
      (reason: Error) => current && setError(reason.message),
    );
    return () => void (current = false);
  }, [wanted, loading, status]);

  useEffect(() => {
    if (recent && !loading) setLog(addRecent(log, recent, filters) ?? { ...log, filters: null });
  }, [log, recent, loading]);

  const oldest = log?.items[0]?.id;
  const loadingOlder = !loading && asked !== null && asked.filters === wanted && asked.before === oldest;
  const loadOlder = async () => {
    if (loading || loadingOlder) return;
    const request = { filters: wanted, before: oldest };
    setAsked(request);
    setError(null);
    const page = await sendAction("activity.page", { ...filters, before: oldest }).catch((reason: Error) => reason);
    // Si mientras tanto se empezó de nuevo, esta página ya no es la que sigue.
    if (latest.current?.filters !== wanted || latest.current.items[0]?.id !== oldest) return;
    setAsked(null);
    if (page instanceof Error) setError(page.message);
    else setLog({ ...latest.current, items: [...page.items, ...latest.current.items], more: page.more });
  };
  return { log: loading && error ? null : log, loading, loadingOlder, error, loadOlder };
}
