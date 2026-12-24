import assert from "node:assert/strict";
import { test } from "node:test";
import { seededRandom } from "../agent/simulated-world.ts";
import { advance, capacity, resize, SPACING, startWalk, type Walk, xAt } from "../src/lib/walk.ts";

const STEP_MS = 50;
const ADVANCE_MS = 250;
const MINUTE = 60_000;
/** Ni apurados caminan más rápido que esto, en píxeles por segundo. */
const TOP_SPEED = 100;

const names = (count: number) => Array.from({ length: count }, (_, i) => `Jugador${i}`);

/** Hace pasar el tiempo y revisa en cada momento que nadie se pise, se salga del piso o salte de lugar. */
function simulate(options: { width: number; minutes: number; playersAt: (now: number) => string[]; seed?: number }) {
  const random = seededRandom(options.seed ?? 1);
  let walk: Walk = startWalk(options.width);
  let before = new Map<string, number>();
  const travelled = new Map<string, number>();
  for (let now = 0; now <= options.minutes * MINUTE; now += STEP_MS) {
    if (now % ADVANCE_MS === 0) walk = advance(walk, { now, players: options.playersAt(now), random });
    const positions = walk.walkers.map((walker) => ({ name: walker.name, x: xAt(walker, now) }));
    assert.ok(positions.length <= capacity(options.width));
    positions.forEach(({ name, x }, i) => {
      assert.ok(x >= SPACING / 2 - 0.01 && x <= options.width - SPACING / 2 + 0.01, `${name} se salió del piso: ${x}`);
      const next = positions[i + 1];
      if (next) assert.ok(next.x - x >= SPACING - 0.01, `${name} pisa a ${next.name} a los ${now} ms`);
      const moved = Math.abs(x - (before.get(name) ?? x));
      assert.ok(moved <= (TOP_SPEED * STEP_MS) / 1000 + 0.01, `${name} saltó ${moved} px`);
      travelled.set(name, (travelled.get(name) ?? 0) + moved);
    });
    before = new Map(positions.map(({ name, x }) => [name, x]));
  }
  return { walk, travelled };
}

for (const width of [1152, 360]) {
  for (const count of [1, 3, 8, 20]) {
    test(`${count} jugadores caminan 10 minutos en ${width} px sin pisarse`, () => {
      const { walk, travelled } = simulate({ width, minutes: 10, playersAt: () => names(count) });
      const shown = Math.min(count, width === 1152 ? 8 : 3);
      assert.deepEqual(walk.walkers.map(({ name }) => name).sort(), names(shown).sort());
      // Con el piso lleno apenas se pueden mover; con lugar, pasean.
      if (count === 1 || (count === 3 && width === 1152)) for (const [name, distance] of travelled) assert.ok(distance > 1000, `${name} caminó ${distance} px`);
    });
  }
}

test("si entran y salen varios a la vez, nadie salta de lugar y todos terminan apareciendo", () => {
  for (let seed = 1; seed <= 5; seed++) {
    const random = seededRandom(seed);
    let online = names(4);
    let next = 4;
    const playersAt = (now: number) => {
      // Los últimos 30 segundos no entra ni sale nadie: tienen que alcanzar para acomodarse.
      if (now % 4000 === 0 && now < 9.5 * MINUTE) {
        online = online.filter(() => random() < 0.6);
        while (online.length < 12 && random() < 0.7) online.push(`Jugador${next++}`);
      }
      return online;
    };
    const { walk } = simulate({ width: 1152, minutes: 10, playersAt, seed });
    assert.equal(walk.walkers.length, Math.min(online.length, 8));
    assert.ok(walk.walkers.every(({ name, leaving }) => online.includes(name) && !leaving));
  }
});

test("el que sale se queda en su lugar mientras se va, y vuelve a entrar si se reconecta", () => {
  const random = seededRandom(1);
  let walk = advance(startWalk(1152), { now: 0, players: ["Ana", "Beto"], random });
  walk = advance(walk, { now: 5000, players: ["Ana"], random });
  const beto = walk.walkers.find(({ name }) => name === "Beto")!;
  assert.equal(beto.leaving, true);
  assert.equal(xAt(beto, 5000), xAt(beto, 5600));
  walk = advance(walk, { now: 5250, players: ["Ana", "Beto"], random });
  assert.equal(walk.walkers.filter(({ name }) => name === "Beto").length, 1);
  walk = advance(walk, { now: 7000, players: ["Ana", "Beto"], random });
  assert.equal(walk.walkers.find(({ name }) => name === "Beto")!.leaving, false);
});

// En estos anchos entran justo, sin que sobre nada.
for (const width of [330, 440, 550, 880]) {
  test(`en ${width} px aparecen todos los que entran, aunque hayan llegado de a uno`, () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { walk } = simulate({ width, minutes: 2, playersAt: (now) => names(Math.min(capacity(width), 1 + Math.floor(now / 5000))), seed });
      assert.equal(walk.walkers.length, capacity(width), `faltó alguien con la semilla ${seed}`);
    }
  });
}

test("los que ya estaban al abrir la página no caen del cielo", () => {
  const walk = startWalk(1152, names(3));
  assert.deepEqual(walk.walkers.map(({ name, pose }) => [name, pose]), names(3).map((name) => [name, "idle"]));
  const later = advance(walk, { now: 0, players: names(4), random: seededRandom(1) });
  assert.deepEqual(later.walkers.filter(({ pose }) => pose === "arrive").map(({ name }) => name), ["Jugador3"]);
});

test("el que habla se queda parado", () => {
  const random = seededRandom(1);
  const players = names(3);
  let walk = startWalk(1152, players);
  let now = 0;
  while (!walk.walkers.some(({ pose }) => pose === "walk")) walk = advance(walk, { now: (now += ADVANCE_MS), players, random });
  const { name } = walk.walkers.find(({ pose }) => pose === "walk")!;
  const x = () => xAt(walk.walkers.find((walker) => walker.name === name)!, now);
  walk = advance(walk, { now: (now += ADVANCE_MS), players, talking: [name], random });
  const before = x();
  for (let i = 0; i < 20; i++) walk = advance(walk, { now: (now += ADVANCE_MS), players, talking: [name], random });
  assert.equal(x(), before);
});

test("al cambiar el ancho se corren lo menos posible, y siguen sin pisarse", () => {
  const random = seededRandom(1);
  let walk = startWalk(1152, names(8));
  const positions = (now: number) => walk.walkers.map((walker) => xAt(walker, now));
  for (let now = 0; now < 5 * MINUTE; now += ADVANCE_MS) {
    walk = advance(walk, { now, players: names(8), random });
    if (now % 3000 !== 0) continue;
    const before = positions(now);
    // Lo que se achica cuando aparece la barra para bajar.
    walk = resize(walk, walk.width === 1152 ? 1137 : 1152, now);
    positions(now).forEach((x, i) => {
      assert.ok(Math.abs(x - before[i]!) <= 15);
      assert.ok(x <= walk.width - SPACING / 2 + 0.01);
      if (i > 0) assert.ok(x - positions(now)[i - 1]! >= SPACING - 0.01);
    });
  }
  walk = advance(resize(walk, 360, 5 * MINUTE), { now: 5 * MINUTE, players: names(8), random });
  assert.equal(walk.walkers.length, 3);
  for (const x of positions(5 * MINUTE)) assert.ok(x >= SPACING / 2 && x <= 360 - SPACING / 2);
});
