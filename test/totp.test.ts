import assert from "node:assert/strict";
import { test } from "node:test";
import { codeAt, matchingStep, newKey, stepAt } from "../src/lib/totp.ts";

/** La clave de los ejemplos del estándar, "12345678901234567890", en base32. */
const KEY = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

test("da los códigos de ejemplo del estándar (RFC 6238, apéndice B)", () => {
  // El estándar los da de 8 números: los de 6 son los últimos.
  for (const [seconds, code] of [
    [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"],
  ] as const) assert.equal(codeAt(KEY, stepAt(seconds * 1000)), code.slice(2));
});

test("vale el código de ahora, el de antes y el que sigue, y ninguno dos veces", () => {
  const now = 1111111111_000;
  const step = stepAt(now);
  const match = (offset: number, used = 0) => matchingStep(KEY, codeAt(KEY, step + offset), used, now);
  assert.deepEqual([-2, -1, 0, 1, 2].map((offset) => match(offset)), [null, step - 1, step, step + 1, null]);
  assert.deepEqual([-1, 0, 1].map((offset) => match(offset, step)), [null, null, step + 1]);
  assert.equal(matchingStep(KEY, "050 471", 0, now), step);
  for (const wrong of ["", "050472", "50471", "0504710", "x".repeat(5000)]) assert.equal(matchingStep(KEY, wrong, 0, now), null);
});

test("cada clave es distinta, de 160 bits y en base32", () => {
  const keys = Array.from({ length: 50 }, newKey);
  assert.equal(new Set(keys).size, 50);
  for (const key of keys) assert.match(key, /^[A-Z2-7]{32}$/);
});
