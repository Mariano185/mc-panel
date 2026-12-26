import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActivityItem, ActivityKind } from "../agent/minecraft-server.ts";
import { describeActivity } from "../src/lib/activity.ts";

const activity = (...kinds: [ActivityKind, string?][]): ActivityItem[] => kinds.map(([kind, player], i) => ({ id: i + 1, at: i * 1000, kind, ...(player && { player }) }));
const texts = (list: ActivityItem[]) => describeActivity(list).map(({ text }) => text);

test("lo más nuevo va primero, en palabras", () => {
  assert.deepEqual(texts(activity(["started"], ["join", "MateAmargo"], ["leave", "MateAmargo"], ["stopped"])), ["Se apagó", "Salió MateAmargo", "Entró MateAmargo", "Se prendió"]);
});

test("una caída se cuenta junto con el arranque que le sigue", () => {
  const [entry, ...others] = describeActivity(activity(["join", "Lunita22"], ["crashed"], ["started"]));
  assert.equal(entry!.text, "Se cayó y volvió a prender");
  // Con la hora de la caída, que es lo que importa, y sin cambiar de renglón al volver.
  assert.deepEqual([entry!.id, entry!.at], [2, 1000]);
  assert.deepEqual(others.map(({ text }) => text), ["Entró Lunita22"]);
});

test("una caída se junta con su arranque aunque en el medio se anote quién salió", () => {
  assert.deepEqual(texts(activity(["crashed"], ["leave", "Lunita22"], ["started"])), ["Salió Lunita22", "Se cayó y volvió a prender"]);
});

test("mientras no volvió, una caída no dice que volvió", () => {
  assert.deepEqual(texts(activity(["crashed"])), ["Se cayó"]);
  assert.deepEqual(texts(activity(["crashed"], ["start_failed"], ["started"])), ["Se prendió", "No logró arrancar", "Se cayó"]);
  assert.deepEqual(texts(activity(["crashed"], ["crashed"], ["started"])), ["Se cayó y volvió a prender", "Se cayó"]);
});

test("lo que sale mal también se cuenta", () => {
  assert.deepEqual(texts(activity(["stop_stuck"], ["stopped"])), ["Se apagó", "El apagado no terminó"]);
  assert.deepEqual(texts(activity(["not_responding"], ["stop_forced"])), ["Se cortó a la fuerza", "Dejó de contestar"]);
});
