import { useEffect, useRef } from "react";
import type { ActivityPage, ServerStatus } from "../../agent/minecraft-server.ts";
import { useActivityLog } from "@/hooks/use-activity-log";
import { useAgentNow } from "@/hooks/use-agent-now";
import { useHydrated } from "@/hooks/use-hydrated";
import { useLive } from "@/hooks/use-live";
import { type ActivityEntry, describeActivity } from "@/lib/activity";
import { formatDayName, formatExactTime } from "@/lib/format";
import { ActivityRow } from "./activity-row";

interface Props {
  initial: { status: ServerStatus | null; page: ActivityPage | null };
}

/** Lo que va pasando en el server, por día y con lo más nuevo arriba. */
export function ActivityLog({ initial }: Props) {
  const status = useLive().snapshot?.status ?? initial.status;
  return (
    <div className="flex max-w-5xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-4xl leading-none font-semibold lg:text-5xl">Bitácora</h1>
        <p className="text-muted-foreground max-w-prose">Lo que va pasando en el server: quién entra, quién sale y cuándo se prende, se apaga o se cae.</p>
      </header>
      {status ? <Log status={status} initial={initial.page ?? { items: [], more: true }} /> : <p className="text-muted-foreground">Esperando al agente…</p>}
    </div>
  );
}

function Log({ status, initial }: { status: ServerStatus; initial: ActivityPage }) {
  const { log, loading, error, loadOlder } = useActivityLog(initial);
  const now = useAgentNow(status);
  // El panel no sabe en qué zona horaria está quien mira: los días se arman recién en el navegador.
  const hydrated = useHydrated();
  const days = Map.groupBy(hydrated ? describeActivity(log.items) : [], ({ at }) => formatDayName(at, now));
  return (
    <>
      {[...days].map(([day, entries]) => <Day key={day} name={day} entries={entries} />)}
      <p role="status" className={error ? "bg-muted rounded-md px-3 py-2" : "sr-only"}>{error}</p>
      {log.more ? (
        <button type="button" disabled={!hydrated} aria-disabled={loading} onClick={loading ? undefined : loadOlder} className="border-input hover:bg-muted min-h-11 self-start rounded-md border px-4 font-medium">
          {loading ? "Buscando…" : "Ver más atrás"}
        </button>
      ) : (
        <TheEnd />
      )}
    </>
  );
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
