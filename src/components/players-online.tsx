import type { Player } from "../../agent/minecraft-server.ts";
import { formatDuration } from "@/lib/format";

/** Los conectados, por escrito: el paisaje no lo ve todo el mundo. `now` es la hora del agente. */
export function PlayersOnline({ players, running, now }: { players: Player[]; running: boolean; now: number }) {
  return (
    <section aria-labelledby="players-online">
      <h2 id="players-online" className="mb-2 text-xl font-semibold">Jugando ahora</h2>
      {players.length === 0 ? (
        <p className="text-muted-foreground">{running ? "No hay nadie conectado." : "El server no está prendido, así que no hay nadie."}</p>
      ) : (
        <ul>
          {players.map(({ name, since }) => (
            <li key={name} className="flex min-h-13 items-center justify-between gap-4 border-b">
              <span className="font-semibold">{name}</span> <span className="text-muted-foreground">Hace {formatDuration(now - since)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
