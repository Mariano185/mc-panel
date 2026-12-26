import { useEffect, useRef, useState } from "react";
import type { ServerStatus } from "../../agent/minecraft-server.ts";
import type { Page } from "../../agent/pages.ts";
import { addRecent, filtersSearch, type Log, type LogFilters } from "@/lib/logs";

/** `filters` son los que se usaron, o null si hay que leer de nuevo. */
type Read<Item> = Page<Item> & { filters: string | null };

interface Props<Item, K extends string> {
  log: Log<Item, K>;
  filters: LogFilters<K>;
  status: ServerStatus;
  /** Lo último que pasó. Falta hasta que llega algo en vivo. */
  recent: Item[] | undefined;
  /** Lo que vino con la página. */
  initial: Page<Item> | null;
}

/**
 * Lo que se va leyendo de la bitácora, o de algo parecido, desde lo último hacia atrás. Lo que va pasando se suma solo. Al
 * cambiar los filtros se empieza de nuevo: mientras tanto queda lo de antes, con `loading`. Si no se pudo, se vuelve a probar
 * cuando cambia el estado, como al volver de un corte.
 */
export function useLog<Item extends { id: number }, K extends string>({ log, filters, status, recent, initial }: Props<Item, K>) {
  const wanted = filtersSearch(log, filters);
  const [read, setRead] = useState<Read<Item> | null>(initial && { ...initial, filters: wanted });
  const [error, setError] = useState<string | null>(null);
  /** Lo último que se pidió de más atrás, mientras no llega. */
  const [asked, setAsked] = useState<{ filters: string; before: number | undefined } | null>(null);
  const latest = useRef(read);
  latest.current = read;
  const loading = read?.filters !== wanted;

  useEffect(() => {
    if (!loading) return setError(null);
    // Si mientras tanto se elige otra cosa, esta respuesta ya no sirve.
    let current = true;
    log.page(filters).then(
      (page) => current && setRead({ ...page, filters: wanted }),
      (reason: Error) => current && setError(reason.message),
    );
    return () => void (current = false);
  }, [wanted, loading, status]);

  useEffect(() => {
    if (recent && !loading) setRead(addRecent(read, recent, (item) => log.matches(item, filters)) ?? { ...read, filters: null });
  }, [read, recent, loading]);

  const oldest = read?.items[0]?.id;
  const loadingOlder = !loading && asked !== null && asked.filters === wanted && asked.before === oldest;
  const loadOlder = async () => {
    if (loading || loadingOlder) return;
    const request = { filters: wanted, before: oldest };
    setAsked(request);
    setError(null);
    const page = await log.page({ ...filters, before: oldest }).catch((reason: Error) => reason);
    // Si mientras tanto se empezó de nuevo, esta página ya no es la que sigue.
    if (latest.current?.filters !== wanted || latest.current.items[0]?.id !== oldest) return;
    setAsked(null);
    if (page instanceof Error) setError(page.message);
    else setRead({ ...latest.current, items: [...page.items, ...latest.current.items], more: page.more });
  };
  return { read: loading && error ? null : read, loading, loadingOlder, error, loadOlder };
}
