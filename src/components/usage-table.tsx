import { MEASURES, type UsageHistory } from "../../agent/minecraft-server.ts";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatMoment, formatSpan } from "@/lib/format";
import { hasHoles, MEASURE_INFO, type Moment, WORST_MOMENT } from "@/lib/usage-history";
import { cn } from "@/lib/utils";

const cell = "py-2 pr-4 last:pr-0";

/** Lo mismo que los gráficos, en números: el promedio, el peor momento y cada momento, con lo más nuevo arriba. */
export function UsageTable({ history: { summary, to }, moments }: { history: UsageHistory; moments: Moment[] }) {
  const hydrated = useHydrated();
  return (
    // Se puede enfocar para correrla con el teclado cuando no entra a lo ancho.
    <div role="region" aria-label="Historial de uso" tabIndex={0} className="bg-card overflow-x-auto rounded-lg px-4 pt-2 pb-4 sm:px-6">
      <table className="w-full tabular-nums">
        <caption className="sr-only">Historial de uso</caption>
        <thead>
          <tr className="text-muted-foreground border-b text-left">
            <th scope="col" className={cn(cell, "font-medium")}>Momento</th>
            {MEASURES.map((measure) => <th key={measure} scope="col" className={cn(cell, "font-medium")}>{MEASURE_INFO[measure].name}</th>)}
          </tr>
        </thead>
        <tbody className="border-input border-b-2">
          <tr className="border-b">
            <th scope="row" className={cn(cell, "text-left font-semibold")}>Promedio</th>
            {MEASURES.map((measure) => <td key={measure} className={cell}>{summary[measure] ? MEASURE_INFO[measure].format(summary[measure].average) : <NoData />}</td>)}
          </tr>
          <tr className="align-top">
            <th scope="row" className={cn(cell, "text-left font-semibold")}>{WORST_MOMENT}</th>
            {MEASURES.map((measure) => {
              const worst = summary[measure]?.worst;
              const { format, worst: name } = MEASURE_INFO[measure];
              return (
                <td key={measure} className={cell}>
                  {worst ? (
                    <>
                      {format(worst.value)} {name !== WORST_MOMENT && <span className="text-muted-foreground block text-sm">{name}</span>}{" "}
                      <span className="text-muted-foreground block text-sm whitespace-nowrap">{hydrated && formatMoment(worst.at, to)}</span>
                    </>
                  ) : (
                    <NoData />
                  )}
                </td>
              );
            })}
          </tr>
        </tbody>
        <tbody>
          {moments.toReversed().map((moment) => (
            <tr key={moment.from} className="border-b">
              <th scope="row" className={cn(cell, "text-left font-normal whitespace-nowrap")}>{hydrated && formatSpan(moment.from, moment.to, to)}</th>
              {moment.point ? (
                MEASURES.map((measure) => {
                  const value = moment.point![measure];
                  return (
                    <td key={measure} className={cell}>
                      {value === null ? <NoData /> : MEASURE_INFO[measure].format(value)}
                      {value !== null && hasHoles(moment.point!, measure) && <span className="text-muted-foreground text-sm">, con huecos</span>}
                    </td>
                  );
                })
              ) : (
                <td colSpan={MEASURES.length} className={cn(cell, "text-muted-foreground")}>Sin datos</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const NoData = () => (
  <>
    <span aria-hidden="true">—</span>
    <span className="sr-only">Sin datos</span>
  </>
);
