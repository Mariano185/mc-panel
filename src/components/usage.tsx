import type { MetricsSample, ServerStatus } from "../../agent/minecraft-server.ts";
import { RECENT_MS } from "../../agent/recent.ts";
import { chartLines, GAP_MS, type Point } from "@/lib/chart";

const MB_PER_GB = 1024;
/** Con poca gente, un gráfico hasta el máximo del server sería una línea pegada al piso. */
const FEW_PLAYERS = 5;

const { format } = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

interface Indicator {
  label: string;
  /** null si ese valor no se pudo medir. */
  value: (sample: MetricsSample) => number | null;
  /** El valor de ahora, si se sabe sin esperar a una muestra. */
  now?: (status: ServerStatus) => number | null;
  unit: (status: ServerStatus) => string;
  /** El valor que llega hasta arriba del gráfico. */
  max: (status: ServerStatus, samples: MetricsSample[]) => number;
}

const INDICATORS: Indicator[] = [
  { label: "TPS", value: ({ tps }) => tps, unit: () => "de 20", max: () => 20 },
  {
    label: "Memoria",
    value: ({ memoryMb }) => memoryMb / MB_PER_GB,
    unit: ({ memoryLimitMb }) => (memoryLimitMb === null ? "GB" : `de ${format(memoryLimitMb / MB_PER_GB)} GB`),
    max: ({ memoryLimitMb }, samples) => (memoryLimitMb ?? Math.max(...samples.map(({ memoryMb }) => memoryMb))) / MB_PER_GB,
  },
  { label: "Procesador", value: ({ cpuPercent }) => cpuPercent, unit: () => "%", max: () => 100 },
  {
    label: "Jugadores",
    value: ({ players }) => players,
    now: ({ state, playersOnline }) => (state === "running" ? playersOnline : null),
    unit: ({ maxPlayers }) => `de ${maxPlayers}`,
    max: (_, samples) => Math.max(FEW_PLAYERS, ...samples.map(({ players }) => players)),
  },
];

/** Lo que mide el server ahora, o null si no está prendido o todavía no se midió nada. */
function currentSample(status: ServerStatus, samples: MetricsSample[], now: number): MetricsSample | null {
  const last = samples.at(-1);
  return status.state === "running" && last && last.at >= status.since && now - last.at <= GAP_MS ? last : null;
}

/** Cómo anda el server: cada número de ahora, con su gráfico de la última hora. */
export function Usage({ status, samples, now }: { status: ServerStatus; samples: MetricsSample[]; now: number }) {
  const current = currentSample(status, samples, now);
  // `now` avanza de a un segundo: la última muestra puede ser más nueva, y tiene que verse.
  const to = Math.max(now, samples.at(-1)?.at ?? 0);
  return (
    <section aria-labelledby="usage" className="bg-card border-b px-4 py-6 md:px-8">
      <h2 id="usage" className="text-muted-foreground mb-4">Uso en la última hora</h2>
      <div className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4 lg:gap-x-10">
        {INDICATORS.map(({ label, value, now: valueNow, unit, max }) => {
          const shown = valueNow ? valueNow(status) : current && value(current);
          return (
            <div key={label} role="group" aria-label={label}>
              <p>{label}</p>
              <p className="mt-1 mb-2 flex items-baseline gap-2">
                {shown !== null ? (
                  <>
                    <span className="text-3xl leading-tight font-semibold">{format(shown)}</span> <span className="text-muted-foreground">{unit(status)}</span>
                  </>
                ) : (
                  <>
                    <span aria-hidden="true" className="text-3xl leading-tight font-semibold">—</span>
                    <span className="sr-only">Sin datos</span>
                  </>
                )}
              </p>
              <Chart lines={chartLines(samples, value, { from: to - RECENT_MS, to, max: max(status, samples) })} live={current !== null} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

const path = (line: Point[]) => line.map(({ x, y }, i) => `${i ? "L" : "M"}${(x * 100).toFixed(2)} ${((1 - y) * 100).toFixed(2)}`).join("");

/** `live` marca con un punto el valor de ahora. El número ya está escrito, así que el dibujo no se lee en voz alta. */
function Chart({ lines, live }: { lines: Point[][]; live: boolean }) {
  const end = lines.at(-1)?.at(-1);
  return (
    <div aria-hidden="true" className="relative mr-1.5 h-12 border-b">
      <svg className="text-chart block size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
        {lines.map((line, i) => (
          <g key={i}>
            <path fill="currentColor" fillOpacity={0.12} d={`${path(line)}V100H${(line[0]!.x * 100).toFixed(2)}Z`} />
            {/* El tramo de largo cero hace que una muestra suelta se vea como un punto. */}
            <path data-line fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" d={`${path(line)}h0`} />
          </g>
        ))}
      </svg>
      {live && end && <span data-now className="bg-chart ring-card absolute -mt-1 -ml-1 size-2 rounded-full ring-2" style={{ left: `${end.x * 100}%`, top: `${(1 - end.y) * 100}%` }} />}
    </div>
  );
}
