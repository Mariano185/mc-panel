import { useAgentNow } from "@/hooks/use-agent-now";
import { useLive } from "@/hooks/use-live";
import type { HomeSnapshot } from "@/lib/live";
import { Landscape } from "./landscape";
import { PlayersOnline } from "./players-online";
import { PowerControls } from "./power-controls";
import { RecentActivity } from "./recent-activity";
import { RecentCheats } from "./recent-cheats";
import { ServerState } from "./server-state";
import { Usage } from "./usage";
import { Walkers } from "./walkers";

/** `initial` es lo que se sabía al armar la página, para no mostrarla vacía. `path` es la dirección del server, y `seesPlayers` si esta cuenta puede ver Jugadores. */
export function Home({ initial, ...props }: { initial: HomeSnapshot | null; path: string; seesPlayers: boolean }) {
  const snapshot = useLive().snapshot ?? initial;
  return snapshot && <LiveHome snapshot={snapshot} {...props} />;
}

function LiveHome({ snapshot, path, seesPlayers }: { snapshot: HomeSnapshot; path: string; seesPlayers: boolean }) {
  const { status, players, console: lines, activity, cheats, metrics } = snapshot;
  const now = useAgentNow(status);
  const online = players.filter((player) => player.status === "online").sort((a, b) => a.since - b.since);
  return (
    <>
      <section aria-label="Estado del server">
        <Landscape state={status.state} className="h-[29rem] lg:h-96">
          <Walkers players={online.map(({ name }) => name)} lines={lines} now={now} />
          {/* Deja pasar los clics a los muñequitos que queden atrás. */}
          <div className="pointer-events-none relative flex flex-wrap items-start justify-between gap-4 p-4 *:pointer-events-auto md:p-8">
            <header>
              <ServerState status={status} now={now} />
            </header>
            {!status.readOnly && <PowerControls status={status} />}
          </div>
        </Landscape>
      </section>
      <Usage status={status} samples={metrics} now={now} />
      <div className="grid gap-10 px-4 py-8 md:px-8 lg:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col gap-8 lg:order-1">
          <PlayersOnline players={online} count={status.playersOnline} running={status.state === "running"} playersPath={seesPlayers ? `${path}/jugadores` : null} now={now} />
          <RecentCheats cheats={cheats} plugin={status.plugin} players={online.length} now={now} path={`${path}/tramposos`} />
        </div>
        <RecentActivity activity={activity} above={`${online.length} ${cheats.at(-1)?.id}`} now={now} path={`${path}/bitacora`} />
      </div>
    </>
  );
}
