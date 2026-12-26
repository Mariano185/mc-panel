import { type ReactNode, useEffect, useRef } from "react";
import type { ActivityItem, ActivityPage, ServerStatus } from "../../agent/minecraft-server.ts";
import { useActivityLog } from "@/hooks/use-activity-log";
import { useActivityPlayers } from "@/hooks/use-activity-players";
import { goTo, useAddressSearch } from "@/hooks/use-address";
import { useAgentNow } from "@/hooks/use-agent-now";
import { useHydrated } from "@/hooks/use-hydrated";
import { useLive } from "@/hooks/use-live";
import { useStillList } from "@/hooks/use-still-list";
import { type ActivityEntry, type ActivityFilters, describeActivity, filtersSearch, readFilters } from "@/lib/activity";
import { formatDayName, formatExactTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ActivityRow } from "./activity-row";

interface Props {
  /** `players` son los que aparecen en la bitácora. */
  initial: { status: ServerStatus | null; page: ActivityPage | null; players: string[] | null };
  search: string;
}

/**
 * Lo que va pasando en el server, por día y con lo más nuevo arriba. Los filtros van en la dirección de la página: `search`
 * es la que se usó para armarla.
 */
export function ActivityLog({ initial, search }: Props) {
  const { snapshot } = useLive();
  const status = snapshot?.status ?? initial.status;
  const filters = readFilters(useAddressSearch(search));
  const players = useActivityPlayers(initial.players, status, snapshot?.activity);
  return (
    <div className="flex max-w-5xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-4xl leading-none font-semibold lg:text-5xl">Bitácora</h1>
        <p className="text-muted-foreground max-w-prose">Lo que va pasando en el server: quién entra, quién sale y cuándo se prende, se apaga o se cae.</p>
      </header>
      <Filters filters={filters} players={players} />
      {status ? <Log status={status} recent={snapshot?.activity} filters={filters} initial={initial.page} /> : <p className="text-muted-foreground">Esperando al agente…</p>}
    </div>
  );
}

const ABOUT: [ActivityFilters["about"], string][] = [[undefined, "Todo"], ["players", "Entradas y salidas"], ["server", "El server"]];

function Filters({ filters, players }: { filters: ActivityFilters; players: string[] }) {
  const hydrated = useHydrated();
  const change = (changes: ActivityFilters) => goTo(filtersSearch({ ...filters, ...changes }), { push: false });
  const { player = "", about } = filters;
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
        {ABOUT.map(([key, label]) => (
          <button
            key={label}
            type="button"
            disabled={!hydrated}
            aria-pressed={key === about}
            onClick={() => change({ about: key })}
            className="hover:bg-muted aria-pressed:bg-muted min-h-11 rounded-md px-3 font-medium aria-pressed:font-semibold"
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface LogProps {
  status: ServerStatus;
  /** Lo último que pasó. Falta hasta que llega algo en vivo. */
  recent: ActivityItem[] | undefined;
  filters: ActivityFilters;
  initial: ActivityPage | null;
}

function Log({ status, recent, filters, initial }: LogProps) {
  const { log, loading, loadingOlder, error, loadOlder } = useActivityLog(filters, status, recent, initial);
  const now = useAgentNow(status);
  // El panel no sabe en qué zona horaria está quien mira: los días se arman recién en el navegador.
  const hydrated = useHydrated();
  const days = Map.groupBy(hydrated && log ? describeActivity(log.items) : [], ({ at }) => formatDayName(at, now));
  return (
    <>
      <p role="status" className={cn("bg-muted rounded-md px-3 py-2", !error && "sr-only")}>{error}</p>
      {(log && hydrated) || error ? null : <p className="text-muted-foreground">Cargando la bitácora…</p>}
      {log && hydrated && (
        <div aria-busy={loading} className={cn("flex flex-col gap-6", loading && "opacity-60")}>
          <StillList key={log.filters}>
            {[...days].map(([day, entries]) => <Day key={day} name={day} entries={entries} />)}
          </StillList>
          {days.size === 0 && <p>{filtersSearch(filters) ? "No hay nada con esos filtros." : "Todavía no pasó nada."}</p>}
          {log.more ? (
            <button type="button" aria-disabled={loadingOlder} onClick={loadOlder} className="border-input hover:bg-muted min-h-11 self-start rounded-md border px-4 font-medium">
              {loadingOlder ? "Buscando…" : "Ver más atrás"}
            </button>
          ) : (
            <TheEnd />
          )}
        </div>
      )}
    </>
  );
}

function StillList({ children }: { children: ReactNode }) {
  return <div ref={useStillList<HTMLDivElement>()} className="relative flex flex-col gap-6 [overflow-anchor:none]">{children}</div>;
}

function Day({ name, entries }: { name: string; entries: ActivityEntry[] }) {
  return (
    <section>
      <h2 className="mb-1 text-xl font-semibold">{name}</h2>
      <ol>
        {entries.map((entry) => <ActivityRow key={entry.id} entry={entry} format={formatExactTime} />)}
      </ol>
    </section>
  );
}

/** Aparece en lugar del botón que se acaba de apretar: toma el foco, para no volver al principio de la página. */
function TheEnd() {
  const text = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) text.current!.focus({ preventScroll: true });
  }, []);
  return <p ref={text} tabIndex={-1} className="text-muted-foreground">Se guardan los últimos 30 días.</p>;
}
