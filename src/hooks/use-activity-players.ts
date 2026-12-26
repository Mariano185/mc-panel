import { useEffect, useState } from "react";
import type { ActivityItem, ServerStatus } from "../../agent/minecraft-server.ts";
import { nameKey } from "../../agent/params.ts";
import { sendAction } from "@/lib/send-action";

/**
 * Los que aparecen en la bitácora, por orden alfabético. Se suman los que van entrando, que están en `recent`. Si no vinieron
 * con la página (`initial` es null), se piden, y se vuelve a probar cuando cambia el estado.
 */
export function useActivityPlayers(initial: string[] | null, status: ServerStatus | null, recent: ActivityItem[] | undefined): string[] {
  const [players, setPlayers] = useState(initial);
  useEffect(() => {
    // Si no se puede, se filtra igual con lo demás: por qué no anda lo dice la bitácora.
    if (!players && status) void sendAction("activity.players", {}).then(setPlayers, () => {});
  }, [players, status]);
  useEffect(() => {
    if (!players || !recent) return;
    const names = new Map(players.map((name) => [nameKey(name), name]));
    for (const { player } of recent) if (player && !names.has(nameKey(player))) names.set(nameKey(player), player);
    if (names.size > players.length) setPlayers([...names.keys()].sort().map((key) => names.get(key)!));
  }, [players, recent]);
  return players ?? [];
}
