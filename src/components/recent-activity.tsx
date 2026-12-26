import type { ActivityItem } from "../../agent/minecraft-server.ts";
import { useGlide, useGlidingList } from "@/hooks/use-glide";
import { describeActivity } from "@/lib/activity";
import { formatExactMoment } from "@/lib/format";
import { ActivityRow } from "./activity-row";

const SHOWN = 10;

/**
 * La bitácora: lo último que pasó, con lo más nuevo arriba. `now` es la hora del agente.
 * En pantallas angostas va abajo de los jugadores, y `players` es cuántos hay: al cambiar, todo se corre.
 */
export function RecentActivity({ activity, players, now }: { activity: ActivityItem[]; players: number; now: number }) {
  const entries = describeActivity(activity).slice(0, SHOWN);
  const section = useGlide<HTMLElement>(players);
  const list = useGlidingList<HTMLOListElement>(entries[0]?.id);
  return (
    <section ref={section} aria-labelledby="recent-activity">
      <h2 id="recent-activity" className="mb-2 text-xl font-semibold">Bitácora</h2>
      {entries.length === 0 && <p className="text-muted-foreground">Todavía no pasó nada.</p>}
      <div className="overflow-hidden">
        <ol ref={list} className="relative">
          {entries.map((entry) => <ActivityRow key={entry.id} entry={entry} format={(at) => formatExactMoment(at, now)} />)}
        </ol>
      </div>
    </section>
  );
}
