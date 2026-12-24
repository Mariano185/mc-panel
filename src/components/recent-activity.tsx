import type { ActivityItem } from "../../agent/minecraft-server.ts";
import { useGlide, useGlidingList } from "@/hooks/use-glide";
import { useHydrated } from "@/hooks/use-hydrated";
import { describeActivity } from "@/lib/activity";
import { formatMoment } from "@/lib/format";

const SHOWN = 10;

/**
 * Lo último que pasó, con lo más nuevo arriba. `now` es la hora del agente.
 * En pantallas angostas va abajo de los jugadores, y `players` es cuántos hay: al cambiar, todo se corre.
 */
export function RecentActivity({ activity, players, now }: { activity: ActivityItem[]; players: number; now: number }) {
  const entries = describeActivity(activity).slice(0, SHOWN);
  const section = useGlide<HTMLElement>(players);
  const list = useGlidingList<HTMLOListElement>(entries[0]?.id);
  const hydrated = useHydrated();
  return (
    <section ref={section} aria-labelledby="recent-activity">
      <h2 id="recent-activity" className="mb-2 text-xl font-semibold">Lo último que pasó</h2>
      {entries.length === 0 && <p className="text-muted-foreground">Todavía no pasó nada.</p>}
      <div className="overflow-hidden">
        <ol ref={list} className="relative">
          {entries.map(({ id, at, text }) => (
            <li key={id} data-id={id} className="flex min-h-10 items-center gap-4">
              <time dateTime={new Date(at).toISOString()} className="text-muted-foreground w-24 shrink-0 tabular-nums">{hydrated && formatMoment(at, now)}</time> <span>{text}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
