import type { DatabaseSync } from "node:sqlite";
import { accessChanged } from "./access.ts";
import type { Account } from "./accounts.ts";
import { newSecret, secretHash } from "./secret.ts";

/** Lleva el nombre del panel porque los puertos de una misma máquina comparten las cookies. */
export const SESSION_COOKIE = "mc-panel-session";
export const SESSION_SECONDS = 30 * 24 * 60 * 60;

export interface Session {
  /** La identifica en la base. Con esto no se puede entrar. */
  hash: string;
  account: Account;
  expiresAt: number;
}

/** Abre una sesión y devuelve el valor de su cookie. */
export function createSession(db: DatabaseSync, accountId: number, now = Date.now()): string {
  const secret = newSecret();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  db.prepare("INSERT INTO sessions (hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)").run(secretHash(secret), accountId, now, now + SESSION_SECONDS * 1000);
  return secret;
}

/** La sesión de esa cookie, o null si no hay ninguna que sirva. */
export function findSession(db: DatabaseSync, cookie: string | undefined, now = Date.now()): Session | null {
  if (!cookie) return null;
  const row = db
    .prepare("SELECT hash, expires_at, account_id, name, is_admin FROM sessions JOIN accounts ON accounts.id = account_id WHERE hash = ? AND expires_at > ?")
    .get(secretHash(cookie), now) as { hash: string; expires_at: number; account_id: number; name: string; is_admin: number } | undefined;
  return row ? { hash: row.hash, expiresAt: row.expires_at, account: { id: row.account_id, name: row.name, isAdmin: row.is_admin === 1 } } : null;
}

export function closeSession(db: DatabaseSync, { hash }: Session) {
  db.prepare("DELETE FROM sessions WHERE hash = ?").run(hash);
  accessChanged();
}

/** Si nadie la cerró desde que se la buscó. */
export const isOpen = (db: DatabaseSync, { hash }: Session) => db.prepare("SELECT 1 FROM sessions WHERE hash = ?").get(hash) !== undefined;
