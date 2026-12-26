import type { DatabaseSync } from "node:sqlite";
import type { Account } from "./account.ts";
import { passwordHashOf } from "./accounts.ts";
import { newSecret, secretHash } from "./secret.ts";

export const PENDING_COOKIE = "mc-panel-code";
export const PENDING_SECONDS = 5 * 60;

interface PendingLogin {
  account: Account;
  /** Si la contraseña cambia mientras tanto, haber puesto la vieja ya no vale. */
  passwordHash: string;
  expiresAt: number;
}

/** Quienes pusieron bien la contraseña y les falta el código. No es una sesión: no da acceso a nada. Reiniciar el panel los borra. */
const pending = new Map<string, PendingLogin>();

/** Devuelve el valor de la cookie con la que sigue en la pantalla del código. */
export function startLogin(db: DatabaseSync, account: Account, now = Date.now()): string {
  for (const [hash, { expiresAt }] of pending) if (expiresAt <= now) pending.delete(hash);
  const secret = newSecret();
  pending.set(secretHash(secret), { account, passwordHash: passwordHashOf(db, account.id), expiresAt: now + PENDING_SECONDS * 1000 });
  return secret;
}

/** De quién es el código que falta. null si no puso la contraseña o si pasó mucho tiempo. */
export function findLogin(db: DatabaseSync, cookie: string | undefined, now = Date.now()): Account | null {
  const login = cookie && pending.get(secretHash(cookie));
  return login && login.expiresAt > now && login.passwordHash === passwordHashOf(db, login.account.id) ? login.account : null;
}

export const finishLogin = (cookie: string) => void pending.delete(secretHash(cookie));
