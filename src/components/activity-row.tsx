import { useHydrated } from "@/hooks/use-hydrated";
import type { ActivityEntry } from "@/lib/activity";
import { WalkerFace } from "./walker-drawing";

/** Un bloque de pasto, para lo que es del server y no de alguien. */
const ServerBlock = () => (
  <svg width={24} height={24} viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden="true" className="shrink-0">
    <path fill="#80593a" d="M0 0h8v8h-8z" />
    <path fill="#6fa83f" d="M0 0h8v3h-8z" />
    <path fill="#5f4329" d="M2 5h1v1h-1zM5 6h1v1h-1z" />
  </svg>
);

/** Un renglón de la bitácora. `format` escribe la hora, que sale recién en el navegador: el panel no sabe en qué zona está quien mira. */
export function ActivityRow({ entry: { id, at, player, text }, format }: { entry: ActivityEntry; format: (at: number) => string }) {
  const hydrated = useHydrated();
  return (
    <li data-id={id} className="flex min-h-10 items-center gap-3">
      <time dateTime={new Date(at).toISOString()} className="text-muted-foreground w-28 shrink-0 tabular-nums">{hydrated && format(at)}</time>{" "}
      {player ? <WalkerFace name={player} /> : <ServerBlock />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{player && <strong className="font-semibold">{player} </strong>}{text}</span>
    </li>
  );
}
