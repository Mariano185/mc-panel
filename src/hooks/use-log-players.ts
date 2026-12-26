import { useEffect, useState } from "react";
import type { ServerStatus } from "../../agent/minecraft-server.ts";
import { type Involved, involved } from "../../agent/pages.ts";
import { nameKey } from "../../agent/params.ts";
import type { Log } from "@/lib/logs";

/**
 * Los que aparecen en la bitácora, o en algo parecido, por orden alfabético. Se suman los que van entrando, que están en `recent`. Si no vinieron
 * con la página (`initial` es null), se piden, y se vuelve a probar cuando cambia el estado.
 */
export function useLogPlayers<Item extends Involved>(
  log: Pick<Log<Item, never>, "players">, initial: string[] | null, status: ServerStatus | null, recent: Item[] | undefined,
): string[] {
  const [players, setPlayers] = useState(initial);
  useEffect(() => {
    // Si no se puede, se filtra igual con lo demás: por qué no anda lo dice la pantalla.
    if (!players && status) void log.players().then(setPlayers, () => {});
  }, [players, status]);
  useEffect(() => {
    if (!players || !recent) return;
    const names = new Map(players.map((name) => [nameKey(name), name]));
    for (const item of recent) for (const name of involved(item)) if (!names.has(nameKey(name))) names.set(nameKey(name), name);
    if (names.size > players.length) setPlayers([...names.keys()].sort().map((key) => names.get(key)!));
  }, [players, recent]);
  return players ?? [];
}
