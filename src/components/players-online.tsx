import { formatDuration } from "@/lib/format";
import type { PlayerBasics } from "@/lib/live";
import { playersSearch } from "@/lib/players";

function withoutNames(count: number) {
  if (count === 0) return "No hay nadie conectado.";
  return count === 1 ? "Hay 1 jugador conectado, pero no se sabe quién es." : `Hay ${count} jugadores conectados, pero no se sabe quiénes son.`;
}

interface Props {
  players: PlayerBasics[];
  count: number;
  running: boolean;
  /** La dirección de Jugadores, o null si esta cuenta no la puede ver. */
  playersPath: string | null;
  now: number;
}

/** Los conectados, por escrito: el paisaje no lo ve todo el mundo. `count` es cuántos dice el juego que hay, y `now` la hora del agente. */
export function PlayersOnline({ players, count, running, playersPath, now }: Props) {
  return (
    <section aria-labelledby="players-online" className="lg:col-start-2 lg:row-start-1">
      <h2 id="players-online" className="mb-2 text-xl font-semibold">Jugando ahora</h2>
      {players.length === 0 ? (
        <p className="text-muted-foreground">{running ? withoutNames(count) : "El server no está prendido, así que no hay nadie."}</p>
      ) : (
        <ul>
          {players.map(({ name, since, creative }) => (
            <li key={name} className="flex min-h-13 items-center gap-4 border-b">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><strong className="font-semibold">{name}</strong>{creative && <> <span className="text-cheat">en creativo</span></>}</span> <span className="text-muted-foreground">Hace {formatDuration(now - since)}</span>{" "}
              {playersPath && (
                <a href={`${playersPath}${playersSearch({ player: name })}`} aria-label={`Ver a ${name}`} className="text-link-light flex min-h-11 items-center px-2 font-semibold hover:underline">
                  Ver
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
