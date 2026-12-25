import { memo, useMemo, useState } from "react";
import { HISTORY_RANGES, type HistoryRange, MEASURES, type ServerStatus, type UsageHistory } from "../../agent/minecraft-server.ts";
import { RANGE_STEP } from "../../agent/ranges.ts";
import { goTo, useAddressSearch } from "@/hooks/use-address";
import { useHydrated } from "@/hooks/use-hydrated";
import { useLive } from "@/hooks/use-live";
import { useUsageHistory } from "@/hooks/use-usage-history";
import { formatDuration } from "@/lib/format";
import { historyAddress, historyMoments, momentAt, RANGE_NAMES, readRange, startNotice } from "@/lib/usage-history";
import { cn } from "@/lib/utils";
import { UsageChart } from "./usage-chart";
import { UsageTable } from "./usage-table";

interface Props {
  initial: { status: ServerStatus | null; history: UsageHistory | null };
  search: string;
}

/**
 * La historia del server: TPS, memoria, procesador y jugadores a lo largo del tiempo, en gráficos o en una tabla.
 * El período va en la dirección de la página: `search` es la que se usó para armarla.
 */
export function Charts({ initial, search }: Props) {
  const status = useLive().snapshot?.status ?? initial.status;
  const range = readRange(useAddressSearch(search));
  if (!status) {
    return (
      <div className="px-4 py-6 md:px-8">
        <h1 className="font-display text-4xl leading-none font-semibold">Gráficos</h1>
        <p className="text-muted-foreground mt-4">Esperando al agente…</p>
      </div>
    );
  }
  return <ChartsScreen status={status} range={range} initial={initial.history} />;
}

function ChartsScreen({ status, range, initial }: { status: ServerStatus; range: HistoryRange; initial: UsageHistory | null }) {
  // La página llega armada desde el panel: hasta que React se engancha, los controles no harían nada.
  const hydrated = useHydrated();
  const { history, error } = useUsageHistory(range, status, initial);
  const [asTable, setAsTable] = useState(false);
  // Mientras llega otro período queda el de antes; si no se pudo traer, mostrarlo con otro botón apretado confundiría.
  const loading = history !== null && history.range !== range;
  const shown = loading && error ? null : history;
  return (
    <div className="flex flex-col gap-4 px-4 py-6 md:px-8">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <h1 className="font-display text-4xl leading-none font-semibold">Gráficos</h1>
        <div role="group" aria-label="Período" className="flex flex-wrap gap-1">
          {HISTORY_RANGES.map((key) => (
            <button
              key={key}
              type="button"
              disabled={!hydrated}
              aria-pressed={key === range}
              onClick={() => goTo(historyAddress(key), { push: false })}
              className="hover:bg-muted aria-pressed:bg-muted min-h-11 rounded-md px-3 font-medium aria-pressed:font-semibold"
            >
              {RANGE_NAMES[key]}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={!hydrated}
          onClick={() => setAsTable(!asTable)}
          className="border-input hover:bg-muted min-h-11 rounded-md border px-4 font-medium sm:ml-auto"
        >
          {asTable ? "Ver gráficos" : "Ver como tabla"}
        </button>
      </header>
      <p role="status" className={cn("bg-muted rounded-md px-3 py-2", !error && "sr-only")}>{error}</p>
      {!shown && !error && <p className="text-muted-foreground">Cargando el historial…</p>}
      {shown && (
        <div aria-busy={loading} className={cn("flex flex-col gap-4", loading && "opacity-60")}>
          <HistoryView key={shown.range} history={shown} memoryLimitMb={status.memoryLimitMb} asTable={asTable} />
        </div>
      )}
    </div>
  );
}

interface HistoryViewProps {
  history: UsageHistory;
  memoryLimitMb: number | null;
  asTable: boolean;
}

/** Con `memo` porque la pantalla se actualiza a cada segundo, y esto solo cuando llegan datos o se señala algo. */
const HistoryView = memo(function HistoryView({ history, memoryLimitMb, asTable }: HistoryViewProps) {
  const hydrated = useHydrated();
  const moments = useMemo(() => historyMoments(history), [history]);
  /** La hora del momento señalado, o null si no se señala ninguno. Es una hora y no un lugar porque la lista se va corriendo. */
  const [pointed, setPointed] = useState<number | null>(null);
  const notice = startNotice(history);
  return (
    <>
      {/* Hasta que React se engancha no se sabe la zona horaria del navegador. */}
      {notice && <p className="bg-muted rounded-md px-3 py-2">{hydrated ? notice : " "}</p>}
      {moments.length === 0 ? (
        history.since !== null && <p className="text-muted-foreground">En este período no hay datos: el server estuvo apagado o no se lo pudo medir.</p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            Cada {asTable ? "renglón" : "punto"} resume hasta {formatDuration(RANGE_STEP[history.range])} y muestra lo peor de ese rato: el TPS más bajo, y lo más alto de lo demás.{" "}
            {!asTable && "Donde la línea se corta, con una marca abajo, no hay datos: el server estaba apagado o no se lo pudo medir. Con un clic, el momento queda fijo hasta que hagas clic afuera."}
          </p>
          {asTable ? (
            <UsageTable history={history} moments={moments} />
          ) : (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(27rem,100%),1fr))] gap-4">
              {MEASURES.map((measure) => (
                <UsageChart
                  key={measure}
                  measure={measure}
                  history={history}
                  moments={moments}
                  memoryLimitMb={memoryLimitMb}
                  pointed={pointed === null ? null : momentAt(moments, pointed)}
                  onPoint={setPointed}
                />
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
});
