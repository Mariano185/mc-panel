import { type FocusEvent, type KeyboardEvent, memo, type PointerEvent, useMemo } from "react";
import type { Measure, UsageHistory } from "../../agent/minecraft-server.ts";
import { useHydrated } from "@/hooks/use-hydrated";
import { areaPath, linePath } from "@/lib/chart";
import { formatMoment, formatSpan } from "@/lib/format";
import { chartDrawing, type ChartDrawing, dotSize, GAP_MARGIN, hasHoles, MEASURE_INFO, type Moment, momentAt, pointedPlace, timeTicks } from "@/lib/usage-history";
import { cn } from "@/lib/utils";

/** Cuántos momentos se saltean con Re Pág y Av Pág: una hora, medio día o dos días. */
const PAGE = 12;

/** Con el foco en un gráfico, por un clic o por el teclado, el momento queda fijo: pasar el mouse no lo cambia. */
const isPinned = () => document.activeElement?.matches("[role=slider]") ?? false;

interface Props {
  measure: Measure;
  history: UsageHistory;
  moments: Moment[];
  memoryLimitMb: number | null;
  /** El lugar del momento señalado, que es el mismo en todos los gráficos. */
  pointed: number | null;
  /** Señala el momento que incluye esa hora. */
  onPoint: (time: number | null) => void;
}

/**
 * Una medida a lo largo del tiempo, con su promedio y su peor momento. Se recorre con el mouse o con las flechas, y
 * lo que se señala se señala en todos. Con un clic, el momento queda fijo hasta hacer otro clic: en un gráfico lo cambia,
 * y afuera lo suelta.
 */
export function UsageChart({ measure, history, moments, memoryLimitMb, pointed, onPoint }: Props) {
  const hydrated = useHydrated();
  const { from, to, range } = history;
  const summary = history.summary[measure];
  const { name, title, worst, format, top } = MEASURE_INFO[measure];
  const max = top(summary?.worst.value ?? 0, memoryLimitMb);
  const drawing = useMemo(() => chartDrawing(moments, measure, { from, to, max }), [moments, measure, from, to, max]);

  const latest = moments.findLastIndex(({ point }) => point !== null);
  const shown = pointed ?? latest;
  const moment = moments[shown]!;
  const value = moment.point?.[measure] ?? null;
  const reading = value === null ? "Sin datos" : format(value);
  const when = formatSpan(moment.from, moment.to, to) + (value !== null && hasHoles(moment.point!, measure) ? ", con huecos" : "");
  const x = (time: number) => ((time - from) / (to - from)) * 100;
  const middle = (moment.from + moment.to) / 2;

  const pointTo = (index: number) => {
    const { from, to } = moments[Math.min(Math.max(index, 0), moments.length - 1)]!;
    onPoint((from + to) / 2);
  };
  const followPointer = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    pointTo(momentAt(moments, from + pointedPlace((event.clientX - left) / width, 1 / width, drawing) * (to - from)));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = {
      ArrowLeft: shown - 1, ArrowDown: shown - 1, ArrowRight: shown + 1, ArrowUp: shown + 1,
      PageUp: shown + PAGE, PageDown: shown - PAGE, Home: 0, End: moments.length - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    pointTo(target);
  };
  const onBlur = (event: FocusEvent) => {
    // De un gráfico a otro, el momento señalado sigue siendo el mismo.
    if (!(event.relatedTarget instanceof Element && event.relatedTarget.matches("[role=slider]"))) onPoint(null);
  };

  return (
    <section aria-labelledby={`${measure}-title`} className="bg-card min-w-0 rounded-lg px-4 pt-4 pb-3 sm:px-6">
      <h2 id={`${measure}-title`} className="text-lg font-semibold">{title}</h2>
      <p className="text-muted-foreground">
        {summary ? (
          <>
            Promedio {format(summary.average)}. {worst}: {format(summary.worst.value)}{" "}
            <time dateTime={new Date(summary.worst.at).toISOString()} className="whitespace-nowrap">{hydrated && `(${formatMoment(summary.worst.at, to)})`}</time>
          </>
        ) : (
          "En este período no se pudo medir."
        )}
      </p>
      <p data-reading className="mt-3 mb-3 flex min-h-7 flex-wrap items-baseline gap-x-2">
        <span className="text-muted-foreground">
          {pointed === null && "Último dato, "}
          {hydrated && when}
        </span>
        <strong className="text-xl leading-7 font-semibold">{reading}</strong>
      </p>
      <div className="text-muted-foreground grid grid-cols-[3rem_minmax(0,1fr)] gap-x-2 text-sm tabular-nums">
        <div aria-hidden="true" className="flex h-52 flex-col justify-between text-right leading-none">
          <span className="-translate-y-1/2">{format(max)}</span>
          <span>{format(max / 2)}</span>
          <span className="translate-y-1/2">{format(0)}</span>
        </div>
        <div
          role="slider"
          tabIndex={hydrated ? 0 : -1}
          aria-disabled={!hydrated}
          aria-label={`${name} a lo largo del tiempo`}
          aria-valuemin={0}
          aria-valuemax={moments.length - 1}
          aria-valuenow={shown}
          aria-valuetext={hydrated ? `${when}: ${reading}` : reading}
          onPointerDown={followPointer}
          // Arrastrar con el botón o el dedo apoyado lo cambia aunque esté fijo.
          onPointerMove={(event) => (event.buttons > 0 || !isPinned()) && followPointer(event)}
          onPointerLeave={(event) => event.pointerType === "mouse" && !isPinned() && onPoint(null)}
          onFocus={() => pointed === null && pointTo(shown)}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
          // El color va acá y no en el dibujo: si el sistema fuerza los suyos, el dibujo hereda el que se lee.
          className="text-chart relative h-52 cursor-crosshair touch-pan-y rounded-sm"
        >
          <Plot drawing={drawing} />
          {pointed !== null && (
            <span
              data-pointed
              className={cn("border-foreground absolute inset-y-0 border-l", !moment.point && "bg-foreground/10 border-r")}
              style={moment.point ? { left: `${x(middle)}%` } : { left: `${x(moment.from)}%`, width: `${x(moment.to) - x(moment.from)}%` }}
            />
          )}
          {/* Recién en el navegador: la política de contenido no deja ubicarlo desde el HTML. */}
          {hydrated && value !== null && (
            <span
              data-dot
              // Es todo borde para que se vea también con los colores forzados del sistema, que borran los fondos.
              className="border-chart outline-card absolute -mt-[5px] -ml-[5px] size-2.5 rounded-full border-[5px] outline-2"
              style={{ left: `${x(middle)}%`, top: `${(1 - Math.min(value / max, 1)) * 100}%` }}
            />
          )}
        </div>
        <div aria-hidden="true" className="relative col-start-2 h-7">
          {hydrated && timeTicks({ range, from, to }).map(({ at, label }, i) => (
            <span key={at} className={cn("absolute top-2 -translate-x-1/2 whitespace-nowrap", i % 2 === 1 && "max-sm:hidden")} style={{ left: `${x(at)}%` }}>{label}</span>
          ))}
        </div>
      </div>
    </section>
  );
}

/** La línea, los puntos sueltos y los huecos de una medida: lo que no cambia al señalar otro momento. */
const Plot = memo(function Plot({ drawing: { lines, dots, gaps } }: { drawing: ChartDrawing }) {
  const hydrated = useHydrated();
  const svg = { "aria-hidden": true, className: "absolute inset-0 size-full overflow-visible", viewBox: "0 0 100 100", preserveAspectRatio: "none" };
  return (
    <>
      <svg {...svg}>
        <path className="stroke-border" d="M0 0H100M0 50H100" vectorEffect="non-scaling-stroke" />
        <path className="stroke-input" d="M0 100H100" vectorEffect="non-scaling-stroke" />
        {lines.map((points, i) => (
          <g key={i}>
            <path fill="currentColor" fillOpacity={0.12} d={areaPath(points)} />
            <path data-line fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" d={linePath(points)} />
          </g>
        ))}
      </svg>
      {/* Van arriba de la línea: por más corto que sea, el hueco la corta. Recién en el navegador, por la política de contenido. */}
      {hydrated && gaps.map(({ from, to }) => (
        <span
          key={from}
          data-gap
          className="border-muted-foreground absolute inset-y-0 border-b-4 bg-[color-mix(in_srgb,var(--muted)_40%,var(--card))]"
          style={{ left: `calc(${from * 100}% - ${GAP_MARGIN}px)`, width: `calc(${(to - from) * 100}% + ${2 * GAP_MARGIN}px)` }}
        />
      ))}
      {/* Los puntos van arriba de todo: si no, los huecos de los costados los taparían. */}
      <svg {...svg}>
        {dots.map((dot) => (
          // Un tramo de largo cero con las puntas redondas: se ve como un punto, sin deformarse con el dibujo.
          <path key={dot.from} data-loose fill="none" stroke="currentColor" strokeWidth={dotSize(dot)} strokeLinecap="round" vectorEffect="non-scaling-stroke" d={`${linePath([dot])}h0`} />
        ))}
      </svg>
    </>
  );
});
