import type { Cheat, PluginState } from "../../agent/minecraft-server.ts";
import { useGlide, useGlidingList } from "@/hooks/use-glide";
import { useHydrated } from "@/hooks/use-hydrated";
import { CHEAT_LOG, describeCheats } from "@/lib/cheats";
import { groupByDay } from "@/lib/logs";
import { LogRow } from "./log-row";
import { PluginNotice } from "./plugin-notice";

const SHOWN = 5;

/**
 * Las últimas trampas, separadas por día, aunque sean de hace mucho. `now` es la hora del agente y `path`, la dirección del historial entero.
 * Va abajo de los jugadores, y `players` es cuántos hay: al cambiar, todo se corre. En pantallas angostas va última, para que los días,
 * que aparecen recién en el navegador, no empujen nada.
 */
export function RecentCheats({ cheats, plugin, players, now, path }: { cheats: Cheat[]; plugin: PluginState; players: number; now: number; path: string }) {
  // Los bloques van solo en la pantalla completa. Hay a lo sumo uno por cada rato en creativo, así que nunca tapan lo demás.
  const entries = describeCheats(cheats.filter(({ kind }) => kind !== "blocks")).slice(0, SHOWN);
  const section = useGlide<HTMLElement>(players);
  const list = useGlidingList<HTMLDivElement>(entries[0]?.id);
  // El panel no sabe en qué día cae cada una para quien mira.
  const days = useHydrated() ? groupByDay(entries, now) : [[" ", entries] as const];
  return (
    <section ref={section} aria-labelledby="recent-cheats" className="lg:col-start-2 lg:row-start-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="recent-cheats" className="text-cheat text-xl font-semibold">Historial de tramposos</h2>
        <a href={path} aria-label="Ver todo el historial de tramposos" className="text-link-light flex min-h-11 items-center font-semibold hover:underline">Ver todo</a>
      </div>
      <PluginNotice plugin={plugin} />
      {entries.length === 0 && <p className="text-muted-foreground mt-2">{CHEAT_LOG.empty}</p>}
      <div className="overflow-hidden">
        <div ref={list} className="relative">
          {entries.length > 0 && days.map(([day, items]) => (
            <div key={day}>
              <h3 className="text-muted-foreground pt-2">{day}</h3>
              <ol>
                {items.map((entry) => <LogRow key={entry.id} entry={entry} />)}
              </ol>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
