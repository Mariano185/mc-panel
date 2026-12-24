import { createHmac, timingSafeEqual } from "node:crypto";

/** Lleva el nombre del panel porque los puertos de una misma máquina comparten las cookies. */
export const SESSION_COOKIE = "mc-panel-session";
export const SESSION_SECONDS = 30 * 24 * 60 * 60;

/** La firma depende del hash: al cambiar la contraseña se cierran todas las sesiones. */
const sign = (expiresAt: string, passwordHash: string) => createHmac("sha256", passwordHash).update(expiresAt).digest();

/** El valor de la cookie: cuándo vence y la firma. */
export function createSession(passwordHash: string, now: number): string {
  const expiresAt = String(now + SESSION_SECONDS * 1000);
  return `${expiresAt}.${sign(expiresAt, passwordHash).toString("base64url")}`;
}

/** Cuándo vence la sesión, o null si la cookie no sirve. */
export function sessionExpiry(cookie: string | undefined, passwordHash: string, now: number): number | null {
  const [, expiresAt, signature] = /^(\d{1,16})\.([\w-]{43})$/.exec(cookie ?? "") ?? [];
  if (!expiresAt || !signature) return null;
  if (!timingSafeEqual(Buffer.from(signature, "base64url"), sign(expiresAt, passwordHash))) return null;
  return Number(expiresAt) > now ? Number(expiresAt) : null;
}
