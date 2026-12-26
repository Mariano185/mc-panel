import { useHydrated } from "@/hooks/use-hydrated";
import { formatExactMoment, formatExactTime } from "@/lib/format";
import type { LogEntry } from "@/lib/logs";
import { cn } from "@/lib/utils";
import { WalkerFace } from "./walker-drawing";

/** Un bloque de pasto, para lo que es del server y no de alguien. */
const ServerBlock = () => (
  <svg width={24} height={24} viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden="true" className="shrink-0">
    <path fill="#80593a" d="M0 0h8v8h-8z" />
    <path fill="#6fa83f" d="M0 0h8v3h-8z" />
    <path fill="#5f4329" d="M2 5h1v1h-1zM5 6h1v1h-1z" />
  </svg>
);

/**
 * Un renglón de la bitácora o de algo parecido. Con `now` dice también el día, si no es hoy: hace falta donde no están separados.
 * La hora sale recién en el navegador: el panel no sabe en qué zona está quien mira.
 */
export function LogRow({ entry: { id, at, player, text, detail }, now }: { entry: LogEntry; now?: number }) {
  const hydrated = useHydrated();
  return (
    <li data-id={id} className="flex min-h-10 items-center gap-3">
      <time dateTime={new Date(at).toISOString()} className={cn("text-muted-foreground shrink-0 tabular-nums", now === undefined ? "w-18" : "w-30")}>{hydrated && (now === undefined ? formatExactTime(at) : formatExactMoment(at, now))}</time>{" "}
      {player ? <WalkerFace name={player} /> : <ServerBlock />}
      <div className="min-w-0 [overflow-wrap:anywhere]">
        {player && <strong className="font-semibold">{player} </strong>}{text}
        {detail && (
          <details className="text-muted-foreground">
            <summary className="text-link-light inline-flex min-h-11 cursor-pointer items-center hover:underline">Ver cuáles</summary>
            <p className="pb-2">{detail}</p>
          </details>
        )}
      </div>
    </li>
  );
}
