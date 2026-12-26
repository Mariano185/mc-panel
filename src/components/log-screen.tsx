import { type ReactNode, useEffect, useRef } from "react";
import type { ServerStatus } from "../../agent/minecraft-server.ts";
import type { Page } from "../../agent/pages.ts";
import { goTo, useAddressSearch } from "@/hooks/use-address";
import { useAgentNow } from "@/hooks/use-agent-now";
import { useHydrated } from "@/hooks/use-hydrated";
import { useLog } from "@/hooks/use-log";
import { useLogPlayers } from "@/hooks/use-log-players";
import { useStillList } from "@/hooks/use-still-list";
import { formatDayName, formatExactTime } from "@/lib/format";
import { filtersSearch, type Log, type LogEntry, type LogFilters, readFilters } from "@/lib/logs";
import { cn } from "@/lib/utils";
import { LogRow } from "./log-row";

/** Lo que vino con la página. `players` son los que aparecen. */
export interface InitialLog<Item> {
  status: ServerStatus | null;
  page: Page<Item> | null;
  players: string[] | null;
}

interface Props<Item, K extends string> {
  log: Log<Item, K>;
  title: string;
  titleColor?: string;
  /** Qué es lo que se está viendo. */
  intro: ReactNode;
  /** Lo que hay que saber antes de leerla, si algo anda mal. */
  notice?: ReactNode;
  status: ServerStatus | null;
  /** Lo último que pasó. Falta hasta que llega algo en vivo. */
  recent: Item[] | undefined;
  initial: InitialLog<Item>;
  search: string;
}

/**
 * La pantalla de la bitácora, o de algo parecido: por día y con lo más nuevo arriba. Los filtros van en la dirección de la
 * página: `search` es la que se usó para armarla.
 */
export function LogScreen<Item extends { id: number; player?: string }, K extends string>({ log, title, titleColor, intro, notice, status, recent, initial, search }: Props<Item, K>) {
  const filters = readFilters(log, useAddressSearch(search));
  const players = useLogPlayers(log, initial.players, status, recent);
  return (
    <div className="flex max-w-5xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
      <header className="flex flex-col gap-2">
        <h1 className={cn("font-display text-4xl leading-none font-semibold lg:text-5xl", titleColor)}>{title}</h1>
        <p className="text-muted-foreground max-w-prose">{intro}</p>
      </header>
      {notice}
      <Filters log={log} filters={filters} players={players} />
      {status ? <Days log={log} filters={filters} status={status} recent={recent} initial={initial.page} /> : <p className="text-muted-foreground">Esperando al agente…</p>}
    </div>
  );
}

function Filters<K extends string>({ log, filters, players }: { log: Pick<Log<never, K>, "kinds">; filters: LogFilters<K>; players: string[] }) {
  const hydrated = useHydrated();
  const change = (changes: LogFilters<K>) => goTo(filtersSearch(log, { ...filters, ...changes }), { push: false });
  const { player = "", kind } = filters;
  const kinds: [K | undefined, string][] = [[undefined, "Todo"], ...(Object.keys(log.kinds) as K[]).map((key): [K, string] => [key, log.kinds[key].label])];
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <label className="flex flex-col gap-1">
        <span className="font-medium">Jugador</span>
        <select disabled={!hydrated} value={player} onChange={(event) => change({ player: event.target.value })} className="bg-card border-input h-11 min-w-44 rounded-md border px-2">
          <option value="">Todos</option>
          {(player && !players.includes(player) ? [...players, player] : players).map((name) => <option key={name}>{name}</option>)}
        </select>
      </label>
      <div role="group" aria-label="Qué ver" className="flex flex-wrap gap-1">
        {kinds.map(([key, label]) => (
          <button
            key={label}
            type="button"
            disabled={!hydrated}
            aria-pressed={key === kind}
            onClick={() => change({ kind: key })}
            className="hover:bg-muted aria-pressed:bg-muted min-h-11 rounded-md px-3 font-medium aria-pressed:font-semibold"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Days<Item extends { id: number }, K extends string>(props: Parameters<typeof useLog<Item, K>>[0]) {
  const { log, filters, status } = props;
  const { read, loading, loadingOlder, error, loadOlder } = useLog(props);
  const now = useAgentNow(status);
  // El panel no sabe en qué zona horaria está quien mira: los días se arman recién en el navegador.
  const hydrated = useHydrated();
  const days = Map.groupBy(hydrated && read ? log.describe(read.items) : [], ({ at }) => formatDayName(at, now));
  return (
    <>
      <p role="status" className={cn("bg-muted rounded-md px-3 py-2", !error && "sr-only")}>{error}</p>
      {(read && hydrated) || error ? null : <p className="text-muted-foreground">Cargando {log.name}…</p>}
      {read && hydrated && (
        <div aria-busy={loading} className={cn("flex flex-col gap-6", loading && "opacity-60")}>
          <StillList key={read.filters}>
            {[...days].map(([day, entries]) => <Day key={day} name={day} entries={entries} />)}
          </StillList>
          {days.size === 0 && <p>{filtersSearch(log, filters) ? "No hay nada con esos filtros." : log.empty}</p>}
          {read.more ? (
            <button type="button" aria-disabled={loadingOlder} onClick={loadOlder} className="border-input hover:bg-muted min-h-11 self-start rounded-md border px-4 font-medium">
              {loadingOlder ? "Buscando…" : "Ver más atrás"}
            </button>
          ) : (
            <TheEnd text={log.end} />
          )}
        </div>
      )}
    </>
  );
}

function StillList({ children }: { children: ReactNode }) {
  return <div ref={useStillList<HTMLDivElement>()} className="relative flex flex-col gap-6 [overflow-anchor:none]">{children}</div>;
}

function Day({ name, entries }: { name: string; entries: LogEntry[] }) {
  return (
    <section>
      <h2 className="mb-1 text-xl font-semibold">{name}</h2>
      <ol>
        {entries.map((entry) => <LogRow key={entry.id} entry={entry} format={formatExactTime} />)}
      </ol>
    </section>
  );
}

/** Aparece en lugar del botón que se acaba de apretar: toma el foco, para no volver al principio de la página. */
function TheEnd({ text: said }: { text: string }) {
  const text = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) text.current!.focus({ preventScroll: true });
  }, []);
  return <p ref={text} tabIndex={-1} className="text-muted-foreground">{said}</p>;
}
