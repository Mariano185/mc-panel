import type { Player } from "../../agent/minecraft-server.ts";
import { formatDuration } from "@/lib/format";

function withoutNames(count: number) {
  if (count === 0) return "No hay nadie conectado.";
  return count === 1 ? "Hay 1 jugador conectado, pero no se sabe quién es." : `Hay ${count} jugadores conectados, pero no se sabe quiénes son.`;
}

/** Los conectados, por escrito: el paisaje no lo ve todo el mundo. `count` es cuántos dice el juego que hay, y `now` la hora del agente. */
export function PlayersOnline({ players, count, running, now }: { players: Player[]; count: number; running: boolean; now: number }) {
  return (
    <section aria-labelledby="players-online">
      <h2 id="players-online" className="mb-2 text-xl font-semibold">Jugando ahora</h2>
      {players.length === 0 ? (
        <p className="text-muted-foreground">{running ? withoutNames(count) : "El server no está prendido, así que no hay nadie."}</p>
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
