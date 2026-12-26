import type { ActivityItem } from "../../agent/minecraft-server.ts";
import { useGlide, useGlidingList } from "@/hooks/use-glide";
import { describeActivity } from "@/lib/activity";
import { LogRow } from "./log-row";

const SHOWN = 10;

/**
 * La bitácora: lo último que pasó, con lo más nuevo arriba. `now` es la hora del agente y `path`, la dirección de la bitácora entera.
 * En pantallas angostas va abajo de los jugadores y de los tramposos, y `above` cambia cuando cambian: ahí todo se corre.
 */
export function RecentActivity({ activity, above, now, path }: { activity: ActivityItem[]; above: string; now: number; path: string }) {
  const entries = describeActivity(activity).slice(0, SHOWN);
  const section = useGlide<HTMLElement>(above);
  const list = useGlidingList<HTMLOListElement>(entries[0]?.id);
  return (
    <section ref={section} aria-labelledby="recent-activity">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="recent-activity" className="text-xl font-semibold">Bitácora</h2>
        <a href={path} aria-label="Ver toda la bitácora" className="text-link-light flex min-h-11 items-center font-semibold hover:underline">Ver toda</a>
      </div>
      {entries.length === 0 && <p className="text-muted-foreground">Todavía no pasó nada.</p>}
      <div className="overflow-hidden">
        <ol ref={list} className="relative">
          {entries.map((entry) => <LogRow key={entry.id} entry={entry} now={now} />)}
        </ol>
      </div>
    </section>
  );
}
