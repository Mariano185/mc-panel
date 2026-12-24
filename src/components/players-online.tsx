import type { Player } from "../../agent/minecraft-server.ts";

/** Los conectados, por escrito: el paisaje no lo ve todo el mundo. */
export function PlayersOnline({ players }: { players: Player[] }) {
  return (
    <section aria-labelledby="players-online">
      <h2 id="players-online" className="mb-2 text-xl font-semibold">Jugando ahora</h2>
      {players.length === 0 ? (
        <p className="text-muted-foreground">No hay nadie conectado.</p>
      ) : (
        <ul>
          {players.map(({ name }) => (
            <li key={name} className="flex min-h-13 items-center border-b font-semibold">{name}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
