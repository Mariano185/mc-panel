import type { ActivityItem, MetricsRange, MetricsSample, Player } from "./minecraft-server.ts";
import { KEEP_EVERY_MS, RECENT_MS } from "./recent.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Jugadores inventados. No corresponden a nadie. */
export function inventedPlayers(now: number): Player[] {
  const player = (name: string, status: Player["status"], ago: number, hours: number, deaths: number, km: number, mobKills: number): Player => ({
    name, status, since: now - ago, ipBanned: false, playedMinutes: hours * 60, deaths, walkedMeters: km * 1000, mobKills,
  });
  return [
    player("MateAmargo", "online", 2 * HOUR + 10 * MINUTE, 62, 41, 184, 1312),
    player("Lunita22", "online", 48 * MINUTE, 41, 28, 97, 846),
    player("ElZorro", "online", 12 * MINUTE, 18, 33, 52, 409),
    player("Cactus_7", "offline", HOUR, 27, 65, 120, 731),
    player("PampaDev", "offline", 3 * DAY, 3, 9, 8, 57),
    player("RompeTodo99", "banned", 2 * DAY, 1, 2, 3, 12),
  ];
}

/** Cómo llegaron a estar así esos jugadores. */
export function inventedActivity(startedAt: number, players: Player[]): ActivityItem[] {
  const past: Omit<ActivityItem, "id">[] = [
    { at: startedAt, kind: "started" },
    ...players.filter(({ since }) => since > startedAt).flatMap(({ name: player, status, since }): Omit<ActivityItem, "id">[] =>
      status === "online" ? [{ at: since, kind: "join", player }] : [{ at: since - 2 * HOUR, kind: "join", player }, { at: since, kind: "leave", player }]),
  ];
  return past.sort((a, b) => a.at - b.at).map((entry, i) => ({ id: i + 1, ...entry }));
}

const SAMPLE_EVERY: Record<MetricsRange, number> = { "1h": KEEP_EVERY_MS, "24h": 5 * MINUTE, "7d": HOUR, "30d": 4 * HOUR };
const LENGTH: Record<MetricsRange, number> = { "1h": RECENT_MS, "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY };

export function inventedHistory(range: MetricsRange, now: number, seed: number): MetricsSample[] {
  const samples: MetricsSample[] = [];
  for (let at = now - LENGTH[range]; at <= now; at += SAMPLE_EVERY[range]) samples.push(pastSample(at, seed));
  return samples;
}

/** La última hora, con los jugadores que de verdad estaban en cada momento. */
export function inventedLastHour(now: number, seed: number, players: Player[]): MetricsSample[] {
  const playersAt = (at: number) => players.filter(({ status, since }) => status === "online" && since <= at).length;
  return inventedHistory("1h", now, seed).map(({ at }) => inventedSample(at, playersAt(at), seededRandom(seed + at)));
}

/** Depende solo del momento, así un mismo punto no cambia entre una consulta y otra. */
function pastSample(at: number, seed: number): MetricsSample {
  const random = seededRandom(seed + Math.floor(at / MINUTE));
  const hour = new Date(at).getHours();
  const hoursFromPeak = Math.min(Math.abs(hour - 21), 24 - Math.abs(hour - 21));
  const players = Math.round(Math.exp(-(hoursFromPeak ** 2) / 14) * 4 * random());
  return inventedSample(at, players, random);
}

export function inventedSample(at: number, players: number, random: () => number): MetricsSample {
  const slow = random() < 0.01 ? 2.5 : 0;
  return {
    at,
    tps: Math.round((20 - slow - random() * 0.1 * (players + 1)) * 10) / 10,
    memoryMb: Math.round(2000 + players * 180 + random() * 350),
    cpuPercent: Math.round(8 + players * 5 + random() * 8 + slow * 8),
    players,
  };
}

export const CHAT = [
  "armamos la granja?", "encontré diamantes", "cuidado, un creeper", "alguien tiene hierro?", "miren esta casa",
  "voy a la mina", "quién dejó el portón abierto?", "traigo madera", "se hace de noche, a dormir", "me perdí de nuevo",
];

/** Números al azar que se repiten con la misma semilla, para que los tests den siempre igual. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}
