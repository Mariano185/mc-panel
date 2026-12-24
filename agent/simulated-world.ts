import type { ActivityItem, ConsoleLine, MetricsRange, MetricsSample, Player } from "./minecraft-server.ts";
import { RANGE_LENGTH, RANGE_STEP } from "./ranges.ts";
import { HIDDEN_ADDRESS } from "./server-log.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Jugadores inventados. No corresponden a nadie. */
export function inventedPlayers(now: number): Player[] {
  const player = (name: string, status: Player["status"], ago: number, hours: number, deaths: number, km: number, mobKills: number): Player => ({
    name, status, since: now - ago, ipKnown: false, ipBanned: false, playedMinutes: hours * 60, deaths, walkedMeters: km * 1000, mobKills,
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

/** De dónde entra el jugador que está en ese lugar de la lista. Son IPs reservadas para ejemplos: no son de nadie. */
export const inventedAddress = (index: number) => `203.0.113.${10 + index}`;

/** Cómo llegaron a estar así esos jugadores. */
export function inventedActivity(startedAt: number, players: Player[]): ActivityItem[] {
  const past: Omit<ActivityItem, "id">[] = [
    { at: startedAt, kind: "started" },
    ...players.filter(({ since }) => since > startedAt).flatMap(({ name: player, status, since }): Omit<ActivityItem, "id">[] =>
      status === "online" ? [{ at: since, kind: "join", player }] : [{ at: since - 2 * HOUR, kind: "join", player }, { at: since, kind: "leave", player }]),
  ];
  return past.sort((a, b) => a.at - b.at).map((entry, i) => ({ id: i + 1, ...entry }));
}

export function inventedHistory(range: MetricsRange, now: number, seed: number): MetricsSample[] {
  const samples: MetricsSample[] = [];
  const span = RANGE_STEP[range];
  for (let at = now - RANGE_LENGTH[range]; at <= now; at += span) samples.push({ ...pastSample(at, seed), span });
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

/** Las tres líneas que deja cada consulta por RCON, como las muestra el agente con el server verdadero. */
export const RCON_QUERY = [
  `Thread RCON Client ${HIDDEN_ADDRESS} started`,
  "Rcon issued server command: /list",
  `Thread RCON Client ${HIDDEN_ADDRESS} shutting down`,
];
export const LAG_WARNING = "Can't keep up! Is the server overloaded? Running 2500ms or 50 ticks behind";
/** Las consultas por RCON son de un programa que pregunta quién juega una vez por minuto. */
export const RCON_EVERY_SECONDS = 60;

type InventedLine = Omit<ConsoleLine, "id">;

/**
 * Lo que fue escribiendo el server desde que arrancó: las entradas y salidas de la actividad,
 * algo de chat mientras cada uno jugaba, un aviso de atraso y las consultas por RCON de cada minuto.
 * El chat termina un minuto antes de `now`, para que no aparezca en un globito.
 */
export function inventedConsole(startedAt: number, now: number, activity: ActivityItem[], seed: number): InventedLine[] {
  const random = seededRandom(seed);
  const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)]!;
  const lines: InventedLine[] = [
    { at: startedAt - 6 * SECOND, kind: "info", text: "Starting minecraft server" },
    { at: startedAt, kind: "info", text: 'Done (5.932s)! For help, type "help"' },
    { at: now - 37 * MINUTE, kind: "warning", text: LAG_WARNING },
  ];
  for (const { at, kind, player } of activity) {
    if (!player || (kind !== "join" && kind !== "leave")) continue;
    lines.push({ at, kind, text: `${player} ${kind === "join" ? "joined" : "left"} the game`, player });
    if (kind === "leave") continue;
    const left = activity.find((other) => other.kind === "leave" && other.player === player && other.at > at)?.at ?? now - MINUTE;
    for (let said = at + (1 + random() * 4) * MINUTE; said < left; said += (2 + random() * 6) * MINUTE) {
      lines.push({ at: Math.round(said / SECOND) * SECOND, kind: "chat", text: pick(CHAT), player });
    }
  }
  for (let at = now - MINUTE; at > startedAt; at -= RCON_EVERY_SECONDS * SECOND) {
    lines.push(...RCON_QUERY.map((text): InventedLine => ({ at, kind: "rcon", text })));
  }
  // El orden de llegada se respeta entre las que tienen la misma hora.
  return lines.sort((a, b) => a.at - b.at);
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
