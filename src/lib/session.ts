import type { DatabaseSync } from "node:sqlite";
import { accessChanged } from "./access.ts";
import { type Account, ACCOUNT_COLUMNS, type AccountRow, toAccount } from "./account.ts";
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

/** Abre una sesión y devuelve el valor de su cookie. `browser` es el nombre del navegador, para reconocerla. */
export function createSession(db: DatabaseSync, accountId: number, browser: string, now = Date.now()): string {
  const secret = newSecret();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  db.prepare("INSERT INTO sessions (hash, account_id, browser, created_at, seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(secretHash(secret), accountId, browser, now, now, now + SESSION_SECONDS * 1000);
  accountSeen(db, accountId, now);
  return secret;
}

/** La sesión de esa cookie, o null si no hay ninguna que sirva. */
export function findSession(db: DatabaseSync, cookie: string | undefined, now = Date.now()): Session | null {
  if (!cookie) return null;
  const row = db
    .prepare(`SELECT hash, expires_at, ${ACCOUNT_COLUMNS} FROM sessions JOIN accounts ON accounts.id = account_id WHERE hash = ? AND expires_at > ?`)
    .get(secretHash(cookie), now) as (AccountRow & { hash: string; expires_at: number }) | undefined;
  return row ? { hash: row.hash, expiresAt: row.expires_at, account: toAccount(row) } : null;
}

const SEEN_EVERY_MS = 60_000;

/** Anota que se está usando. A lo sumo una vez por minuto, para no escribir en cada pedido. */
export function markSeen(db: DatabaseSync, { hash, account }: Session, now = Date.now()) {
  const { changes } = db.prepare("UPDATE sessions SET seen_at = ? WHERE hash = ? AND seen_at <= ?").run(now, hash, now - SEEN_EVERY_MS);
  if (changes) accountSeen(db, account.id, now);
}

const accountSeen = (db: DatabaseSync, id: number, now: number) => db.prepare("UPDATE accounts SET last_seen_at = ? WHERE id = ?").run(now, id);

/** Una sesión abierta, para mostrarla. */
export interface OpenSession {
  /** Para poder cerrarla. Con esto no se puede entrar. */
  id: number;
  browser: string;
  seenAt: number;
  isCurrent: boolean;
}

/** Dónde está abierta la cuenta: primero esta sesión, y después de la más nueva a la más vieja. */
export const openSessions = (db: DatabaseSync, { hash, account }: Session, now = Date.now()) =>
  (db.prepare("SELECT rowid AS id, browser, seen_at AS seenAt, hash = ? AS isCurrent FROM sessions WHERE account_id = ? AND expires_at > ? ORDER BY isCurrent DESC, seen_at DESC")
    .all(hash, account.id, now) as unknown as (Omit<OpenSession, "isCurrent"> & { isCurrent: number })[])
    .map((session): OpenSession => ({ ...session, isCurrent: session.isCurrent === 1 }));

export function closeSession(db: DatabaseSync, { hash }: Session) {
  db.prepare("DELETE FROM sessions WHERE hash = ?").run(hash);
  accessChanged();
}

/** Cierra otra sesión de esta misma cuenta. */
export function closeOther(db: DatabaseSync, { hash, account }: Session, id: number) {
  db.prepare("DELETE FROM sessions WHERE rowid = ? AND account_id = ? AND hash != ?").run(id, account.id, hash);
  accessChanged();
}

/** Cierra todas las de una cuenta, salvo esa si se la pasa. */
export function closeAll(db: DatabaseSync, accountId: number, except?: Session) {
  db.prepare("DELETE FROM sessions WHERE account_id = ? AND hash IS NOT ?").run(accountId, except?.hash ?? null);
}

/** Si nadie la cerró desde que se la buscó. */
export const isOpen = (db: DatabaseSync, { hash }: Session) => db.prepare("SELECT 1 FROM sessions WHERE hash = ?").get(hash) !== undefined;
