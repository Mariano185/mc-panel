import { createHmac, randomBytes } from "node:crypto";

/** El código que cambia cada 30 segundos (TOTP, RFC 6238), con lo que usan todas las apps: SHA-1 y 6 números. */
const STEP_MS = 30_000;
const DIGITS = 6;
/** Las letras y los números de base32, que es como se escribe la clave en las apps. */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Una clave nueva, de 160 bits. */
export const newKey = () => Array.from(randomBytes(32), (byte) => ALPHABET[byte % 32]).join("");

/** Qué tramo de 30 segundos es. */
export const stepAt = (now: number) => Math.floor(now / STEP_MS);

/** El código de un tramo. */
export function codeAt(key: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", fromBase32(key)).update(counter).digest();
  const offset = digest.at(-1)! & 0xf;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS).padStart(DIGITS, "0");
}

/**
 * De qué tramo es ese código, o null si no es ninguno. Vale también el tramo de antes y el de después, por si el reloj del
 * celular está corrido. `usedStep` es el último que ya se usó: ni ese ni los anteriores sirven de nuevo.
 */
export function matchingStep(key: string, code: string, usedStep: number, now: number): number | null {
  const typed = code.replaceAll(/\s/g, "");
  const current = stepAt(now);
  return [current - 1, current, current + 1].find((step) => step > usedStep && codeAt(key, step) === typed) ?? null;
}

/** Lo que lee la app en el QR. */
export function keyAddress(key: string, account: string): string {
  const issuer = "Panel de Minecraft";
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?${new URLSearchParams({ secret: key, issuer }).toString().replaceAll("+", "%20")}`;
}

function fromBase32(text: string): Buffer {
  const bits = [...text].map((letter) => ALPHABET.indexOf(letter).toString(2).padStart(5, "0")).join("");
  return Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
}
