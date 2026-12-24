import { useAgentNow } from "@/hooks/use-agent-now";
import { useLive } from "@/hooks/use-live";
import type { Snapshot } from "@/lib/live";
import { Landscape } from "./landscape";
import { PlayersOnline } from "./players-online";
import { ServerState } from "./server-state";
import { Walkers } from "./walkers";

/** `initial` es lo que se sabía al armar la página, para no mostrarla vacía. */
export function Home({ initial }: { initial: Snapshot | null }) {
  const snapshot = useLive().snapshot ?? initial;
  return snapshot && <LiveHome snapshot={snapshot} />;
}

function LiveHome({ snapshot: { status, players, console: lines } }: { snapshot: Snapshot }) {
  const now = useAgentNow(status);
  const online = players.filter((player) => player.status === "online").sort((a, b) => a.since - b.since);
  return (
    <>
      <section aria-label="Estado del server">
        <Landscape state={status.state} className="h-[29rem] lg:h-96">
          <Walkers players={online.map(({ name }) => name)} lines={lines} now={now} />
          <header className="relative w-fit max-w-full p-4 md:p-8">
            <ServerState status={status} now={now} />
          </header>
        </Landscape>
      </section>
      <div className="p-4 md:p-8">
        <PlayersOnline players={online} />
      </div>
    </>
  );
}
