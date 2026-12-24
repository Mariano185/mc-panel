/**
 * Por dónde andan los muñequitos. No sabe nada del dibujo: recibe el tiempo y los jugadores,
 * y devuelve dónde está y qué hace cada uno.
 *
 * Nunca se pisan porque cada uno reserva todo el tramo que va a caminar,
 * y nadie elige un destino dentro del lugar de otro.
 */

/** El lugar que ocupa cada uno, contando su nombre, en píxeles. */
export const SPACING = 110;
const MARGIN = SPACING / 2;
const MAX_WALKERS = 8;

/** Píxeles por segundo. */
const STROLL_SPEED = 48;
const HURRY_SPEED = 96;
const MAX_STROLL = 240;
const MIN_STROLL = 24;

/** Lo que dura cada cosa. Los dibujos de walkers.css tardan lo mismo o un poco menos. */
const ARRIVE_MS = 1000;
const LEAVE_MS = 700;
const JUMP_MS = 600;
const WAVE_MS = 1600;

export interface Walker {
  name: string;
  pose: "arrive" | "idle" | "walk" | "jump" | "wave";
  /** El centro, desde el borde izquierdo del piso. Si no camina, los dos son iguales. */
  from: number;
  to: number;
  startedAt: number;
  endsAt: number;
  facing: 1 | -1;
  /** Cuántas veces saltó. */
  jumps: number;
  /** Ya se desconectó: ocupa su lugar hasta que termina de irse. */
  leaving: boolean;
}

export interface Walk {
  width: number;
  /** De izquierda a derecha. */
  walkers: Walker[];
}

/** Cuántos entran sin pisarse. */
export const capacity = (width: number) => Math.min(MAX_WALKERS, Math.floor(width / SPACING));

export function xAt({ from, to, startedAt, endsAt }: Walker, now: number): number {
  return now >= endsAt ? to : from + ((to - from) * (now - startedAt)) / (endsAt - startedAt);
}

/** Un piso con los que ya estaban, parados y repartidos. */
export function startWalk(width: number, players: string[] = []): Walk {
  const seated = players.slice(0, capacity(width));
  return { width, walkers: seated.map((name, i) => ({ ...arrive(name, seat(i, seated.length, width), 0), pose: "idle", endsAt: 0 })) };
}

/** Los mismos en un piso de otro ancho. Solo se corren los que quedarían afuera, y lo menos posible. */
export function resize(walk: Walk, width: number, now: number): Walk {
  const room = capacity(width);
  const staying = walk.walkers.length <= room ? walk.walkers : walk.walkers.filter(({ leaving }) => !leaving).slice(0, room);
  return {
    width,
    walkers: staying.map((walker, i) => {
      const limit = width - MARGIN - (staying.length - 1 - i) * SPACING;
      const x = Math.min(xAt(walker, now), limit);
      if (Math.max(xAt(walker, now), walker.to) <= limit) return walker;
      return { ...(walker.pose === "walk" ? stand(walker, now, 0) : walker), from: x, to: x };
    }),
  };
}

export interface Moment {
  now: number;
  players: string[];
  /** Los que tienen un globito: se quedan parados, así se puede leer. */
  talking?: string[];
  random: () => number;
}

export function advance(walk: Walk, { now, players, talking = [], random }: Moment): Walk {
  const { width } = walk;
  let walkers = walk.walkers
    .filter((walker) => !walker.leaving || now < walker.endsAt)
    .map((walker) => (walker.leaving || players.includes(walker.name) ? walker : { ...stand(walker, now, LEAVE_MS), leaving: true }));

  const waiting = players
    .filter((name) => !walkers.some((walker) => walker.name === name))
    .slice(0, Math.max(0, capacity(width) - walkers.length));
  if (walkers.length === 0) {
    walkers = waiting.splice(0).map((name, i, all) => arrive(name, seat(i, all.length, width), now));
  }
  while (waiting.length > 0) {
    const spot = widestSpot(walkers, width, now);
    if (!spot) break;
    walkers.splice(spot.index, 0, arrive(waiting.shift()!, spot.x, now));
  }

  // Si alguien espera porque los huecos son chicos, todos se corren para juntarlos en uno.
  const seats = walkers.length + waiting.length;
  const crowded = waiting.length > 0;
  walkers.forEach((walker, i) => {
    if (walker.leaving) return;
    if (!crowded && talking.includes(walker.name)) {
      if (walker.pose === "walk") walkers[i] = stand(walker, now, 0);
      return;
    }
    if (now < walker.endsAt && !(crowded && walker.pose === "idle")) return;
    const [low, high] = rangeBetween(walkers[i - 1], walkers[i + 1], width, now);
    walkers[i] = crowded
      ? walkTo(walker, clamp(seat(i, seats, width), low, high), HURRY_SPEED, now)
      : wander(walker, low, high, now, random);
  });

  const changed = walkers.length !== walk.walkers.length || walkers.some((walker, i) => walker !== walk.walkers[i]);
  return changed ? { width, walkers } : walk;
}

/** El centro de cada lugar cuando el piso se reparte en partes iguales. */
const seat = (index: number, total: number, width: number) => (width * (index + 0.5)) / total;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

function arrive(name: string, x: number, now: number): Walker {
  return { name, pose: "arrive", from: x, to: x, startedAt: now, endsAt: now + ARRIVE_MS, facing: 1, jumps: 0, leaving: false };
}

function stand(walker: Walker, now: number, ms: number, pose: Walker["pose"] = "idle"): Walker {
  const x = xAt(walker, now);
  return { ...walker, pose, from: x, to: x, startedAt: now, endsAt: now + ms };
}

function walkTo(walker: Walker, to: number, speed: number, now: number): Walker {
  const from = xAt(walker, now);
  const distance = Math.abs(to - from);
  // Exacto: si el piso entra justo, medio píxel de menos deja a alguien sin lugar.
  if (distance === 0) return walker.pose === "idle" ? walker : stand(walker, now, 0);
  return { ...walker, pose: "walk", from, to, startedAt: now, endsAt: now + (distance / speed) * 1000, facing: to > from ? 1 : -1 };
}

/** Lo que hace uno cuando termina lo anterior: descansa un rato y después pasea, salta o saluda. */
function wander(walker: Walker, low: number, high: number, now: number, random: () => number): Walker {
  const rest = () => stand(walker, now, 300 + random() * 1200);
  if (walker.pose !== "idle") return rest();
  const choice = random();
  if (choice < 0.12) return { ...stand(walker, now, JUMP_MS, "jump"), jumps: walker.jumps + 1 };
  if (choice < 0.24) return stand(walker, now, WAVE_MS, "wave");
  const x = xAt(walker, now);
  const to = low + random() * (high - low);
  const nearby = clamp(to, x - MAX_STROLL, x + MAX_STROLL);
  return Math.abs(nearby - x) < MIN_STROLL ? rest() : walkTo(walker, nearby, STROLL_SPEED, now);
}

/** Entre dónde puede estar el centro de uno sin pisar a los que tiene al lado. */
function rangeBetween(previous: Walker | undefined, next: Walker | undefined, width: number, now: number): [number, number] {
  return [
    previous ? Math.max(xAt(previous, now), previous.to) + SPACING : MARGIN,
    next ? Math.min(xAt(next, now), next.to) - SPACING : width - MARGIN,
  ];
}

function widestSpot(walkers: Walker[], width: number, now: number): { index: number; x: number } | null {
  let widest = { index: 0, x: 0, size: -1 };
  for (let index = 0; index <= walkers.length; index++) {
    const [low, high] = rangeBetween(walkers[index - 1], walkers[index], width, now);
    if (high - low > widest.size) widest = { index, x: (low + high) / 2, size: high - low };
  }
  return widest.size >= 0 ? widest : null;
}
