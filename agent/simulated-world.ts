import type { ActivityItem, Amounts, BlockWork, Cheat, CheatDetail, ConsoleLine, MetricsSample, Player, UsedCommand } from "./minecraft-server.ts";
import { KEEP_EVERY_MS, nextId, RECENT_MS } from "./recent.ts";
import { HIDDEN_ADDRESS } from "./server-log.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Jugadores inventados. No corresponden a nadie. */
export function inventedPlayers(now: number): Player[] {
  const player = (name: string, status: Player["status"], ago: number, hours: number, deaths: number, km: number, mobKills: number): Player => ({
    name, status, since: now - ago, ipKnown: false, ipBan: null, playedMinutes: hours * 60, deaths, walkedMeters: km * 1000, mobKills,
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

/** Lo que pasó en los últimos 30 días, hasta que esos jugadores quedaron como están. */
export function inventedActivity(startedAt: number, players: Player[], seed: number): ActivityItem[] {
  const random = seededRandom(seed);
  const off = timesOff(startedAt);
  const past: Omit<ActivityItem, "id">[] = off.flatMap(({ from, to, stoppedBy, startedBy }): Omit<ActivityItem, "id">[] => [
    { at: from - 14 * SECOND, kind: "stop", by: stoppedBy }, { at: from, kind: "stopped" }, { at: to - 6 * SECOND, kind: "start", by: startedBy }, { at: to, kind: "started" },
  ]);
  // Una caída, a una hora en la que no jugaba nadie.
  const crashedAt = startedAt - 5 * DAY - 6 * HOUR;
  past.push({ at: crashedAt, kind: "crashed" }, { at: crashedAt + 45 * SECOND, kind: "started" });
  for (const { name: player, status, since } of players) {
    const lastJoin = status === "online" ? since : since - 2 * HOUR;
    past.push({ at: lastJoin, kind: "join", player });
    if (status !== "online") past.push({ at: since, kind: "leave", player });
    if (status === "banned") past.push({ at: since, kind: "ban", player, by: "MateAmargo" });
    // Antes, algunos días, un rato.
    for (let day = 1; day <= 29; day++) {
      const join = startedAt - day * DAY + Math.floor(random() * 6 * HOUR);
      const leave = join + Math.floor((0.2 + random() * 2.3) * HOUR);
      const wasOff = off.some(({ from, to }) => leave >= from && join <= to);
      if (random() < 0.4 && leave < lastJoin && !wasOff) past.push({ at: join, kind: "join", player }, { at: leave, kind: "leave", player });
    }
  }
  // Los ve solo quien ve la consola.
  for (const [ago, note] of [[3, { command: "time set day" }], [26, { command: "say mañana a la noche hay evento" }], [27, { command: "authme", secret: true }]] as const) {
    past.push({ at: startedAt - ago * HOUR, kind: "command", by: "MateAmargo", ...note });
  }
  let last = 0;
  return past.sort((a, b) => a.at - b.at).map((entry) => ({ id: (last = nextId(last, entry.at)), ...entry }));
}

/** Los que tienen op, según las trampas de antes. */
export const INVENTED_OPS = ["MateAmargo", "Lunita22"];

/** Lo que sacan del creativo, y cuánto como mucho. */
const LOOT: [string, number][] = [
  ["diamond_block", 32], ["gunpowder", 64], ["elytra", 1], ["totem_of_undying", 2], ["golden_apple", 8], ["ender_pearl", 16], ["experience_bottle", 64], ["shulker_box", 3], ["oak_log", 64],
];

const BLOCKS = ["glass", "stone", "dirt", "oak_planks", "stone_bricks", "torch", "grass_block"];

/** Los bloques que alguien pone y rompe en un rato en creativo. */
export function inventedWork(random: () => number): BlockWork {
  const some = () => Object.fromEntries(BLOCKS.filter(() => random() < 0.4).map((block) => [block, 1 + Math.floor(random() * 40)]));
  return { placed: { ...some(), cobblestone: 1 + Math.floor(random() * 20) }, broken: some() };
}

const COMMANDS: UsedCommand[] = [
  { command: "give", args: "@s golden_apple 3" }, { command: "give", args: "Lunita22 elytra" }, { command: "give", args: "@a cooked_beef 16" }, { command: "effect", args: "give @s speed 60" },
  { command: "xp", args: "add @s 30 levels" }, { command: "enchant", args: "@s sharpness 5" }, { command: "fly", args: "" }, { command: "god", args: "" },
];

export const inventedCommand = (random: () => number): UsedCommand => COMMANDS[Math.floor(random() * COMMANDS.length)]!;

/** Entre una y cinco cosas. */
export function inventedLoot(random: () => number): Amounts {
  const left = [...LOOT];
  const items: Amounts = {};
  for (let i = Math.floor(random() * 5); i >= 0; i--) {
    const [item, most] = left.splice(Math.floor(random() * left.length), 1)[0]!;
    items[item] = 1 + Math.floor(random() * most);
  }
  return items;
}

/**
 * Las trampas de antes: ratos en creativo o espectador y comandos, mientras cada uno jugaba según la bitácora, op, y algunas más viejas
 * que ella. El último que entró se acaba de pasar a creativo, y ya sacó algo.
 */
export function inventedCheats(now: number, activity: ActivityItem[], seed: number): Cheat[] {
  const random = seededRandom(seed);
  const cheats: ({ at: number; player: string } & CheatDetail)[] = [];
  const spell = (player: string, from: number, length: number) => {
    const start = from + Math.floor(length * (0.1 + random() * 0.3));
    const seconds = Math.floor(20 + random() * Math.min(900, (length * 0.4) / SECOND));
    const mode = random() < 0.8 ? "creative" : "spectator";
    if (mode === "creative") {
      cheats.push({ at: start + Math.floor(seconds / 3) * SECOND, player, kind: "take", items: inventedLoot(random) });
      if (random() < 0.5) cheats.push({ at: start + seconds * SECOND, player, kind: "blocks", ...inventedWork(random) });
    }
    cheats.push({ at: start, player, kind: "mode", mode }, { at: start + seconds * SECOND, player, kind: "mode", mode: "survival", from: mode, seconds });
  };
  for (const { at, kind, player } of activity) {
    if (kind !== "join" || !player) continue;
    const left = activity.find((other) => other.kind === "leave" && other.player === player && other.at > at);
    if (left && random() < 0.5) spell(player, at, left.at - at);
    if (INVENTED_OPS.includes(player) && random() < 0.4) cheats.push({ at: at + MINUTE, player, kind: "command", ...inventedCommand(random) });
  }
  const oldest = activity[0]!.at;
  for (let day = 2; day <= 60; day += 5) spell(random() < 0.5 ? "Cactus_7" : "MateAmargo", oldest - day * DAY, HOUR);
  cheats.push({ at: oldest - 57 * DAY, player: "MateAmargo", kind: "op", given: true, console: true }, { at: oldest - 9 * DAY, player: "MateAmargo", kind: "op", given: true, to: "Lunita22" });
  const newcomer = activity.findLast(({ kind }) => kind === "join")!;
  const at = Math.floor((newcomer.at + now) / 2);
  cheats.push({ at, player: newcomer.player!, kind: "mode", mode: "creative" }, { at: at + 14 * SECOND, player: newcomer.player!, kind: "take", items: { diamond_block: 10 } });
  return cheats.sort((a, b) => a.at - b.at).map((cheat, i) => ({ id: i + 1, ...cheat }));
}

/** Los ratos en que el server simulado estuvo apagado, del más viejo al más nuevo, para que el historial tenga huecos. */
function timesOff(startedAt: number) {
  const firstOff = startedAt - 12 * DAY;
  return [
    { from: firstOff, to: firstOff + 14 * HOUR, stoppedBy: "MateAmargo", startedBy: "ElZorro" },
    // El último termina cuando se prendió por última vez.
    { from: startedAt - 2 * HOUR - 10 * MINUTE, to: startedAt, stoppedBy: "ElZorro", startedBy: "MateAmargo" },
  ];
}

/** Una muestra por minuto desde `from` hasta antes de `to`, como las que guarda el agente de un server de verdad. */
export function inventedMinutes({ from, to, startedAt, seed }: { from: number; to: number; startedAt: number; seed: number }): MetricsSample[] {
  const off = timesOff(startedAt);
  const minutes: MetricsSample[] = [];
  for (let at = Math.ceil(from / MINUTE) * MINUTE; at < to; at += MINUTE) {
    if (!off.some((time) => at >= time.from && at < time.to)) minutes.push(pastMinute(at, seed));
  }
  return minutes;
}

/** La última hora, con los jugadores que de verdad estaban en cada momento. */
export function inventedLastHour(now: number, seed: number, players: Player[]): MetricsSample[] {
  const playersAt = (at: number) => players.filter(({ status, since }) => status === "online" && since <= at).length;
  const samples: MetricsSample[] = [];
  for (let at = now - RECENT_MS; at <= now; at += KEEP_EVERY_MS) samples.push(inventedSample(at, playersAt(at), seededRandom(seed + at)));
  return samples;
}

/** Depende solo del momento, así un mismo punto no cambia entre una consulta y otra. Se juega más a la noche. */
function pastMinute(at: number, seed: number): MetricsSample {
  const hour = new Date(at).getHours();
  const hoursFromPeak = Math.min(Math.abs(hour - 21), 24 - Math.abs(hour - 21));
  // La gente cambia cada media hora, no a cada minuto.
  const crowd = seededRandom(seed + Math.floor(at / (30 * MINUTE)))();
  const players = Math.round(Math.exp(-(hoursFromPeak ** 2) / 14) * 5 * crowd);
  return inventedSample(at, players, seededRandom(seed + at / MINUTE), pastLag(at, seed));
}

/** Cuántos TPS perdía el server en ese minuto. Algunas horas tienen un mal rato, de pocos minutos. */
function pastLag(at: number, seed: number): number {
  const random = seededRandom(seed + 7919 * Math.floor(at / HOUR));
  if (random() > 0.03) return 0;
  const start = random() * 45;
  const length = 3 + random() * 10;
  const minute = (at % HOUR) / MINUTE;
  return minute >= start && minute < start + length ? 2 + random() * 6 : 0;
}

/** `lag` es cuántos TPS está perdiendo. */
export function inventedSample(at: number, players: number, random: () => number, lag = random() < 0.01 ? 2.5 : 0): MetricsSample {
  return {
    at,
    tps: Math.round((20 - lag - random() * 0.1 * (players + 1)) * 10) / 10,
    memoryMb: Math.round(2000 + players * 180 + random() * 350),
    cpuPercent: Math.min(100, Math.round(8 + players * 5 + random() * 8 + lag * 8)),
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
 * Lo que fue escribiendo el server desde que arrancó: las entradas y salidas de la bitácora,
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
