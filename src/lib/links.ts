import type { DatabaseSync } from "node:sqlite";
import { newSecret, secretHash } from "./secret.ts";

const HOUR = 60 * 60 * 1000;
/** Lo que duran los enlaces del admin y los de cambiar la contraseña. */
export const LINK_HOURS = 24;

/** Para qué sirve: crear una cuenta, o ponerle otra contraseña a una que ya está. */
type LinkKind = "account" | "password";

/** Por qué un enlace no sirve. */
export type LinkProblem = "unknown" | "used" | "expired" | "cancelled";

export const LINK_PROBLEMS: Record<LinkProblem, string> = {
  unknown: "No existe. Fijate si lo copiaste entero.",
  used: "Este enlace ya se usó, y sirve una sola vez. Si te hace falta, pedí otro.",
  expired: "Este enlace venció. Pedí otro.",
  cancelled: "Este enlace se anuló. Pedí otro.",
};

export interface Link {
  hash: string;
  /** La cuenta a la que le cambia la contraseña. */
  accountId: number | null;
  forAdmin: boolean;
  expiresAt: number;
}

interface LinkRow {
  hash: string;
  account_id: number | null;
  for_admin: number;
  expires_at: number;
  used_at: number | null;
  cancelled_at: number | null;
}

/** El enlace con el que se crea la cuenta de admin. Anula el que se haya dado antes. Devuelve su dirección, sin el nombre del panel. */
export function createAdminLink(db: DatabaseSync, now = Date.now()): string {
  const secret = newSecret();
  db.prepare("UPDATE links SET cancelled_at = ? WHERE for_admin = 1 AND used_at IS NULL AND cancelled_at IS NULL").run(now);
  db.prepare("INSERT INTO links (hash, kind, for_admin, created_at, expires_at) VALUES (?, 'account', 1, ?, ?)")
    .run(secretHash(secret), now, now + LINK_HOURS * HOUR);
  return `/invitacion/${secret}`;
}

/** El enlace con el que esa cuenta se pone otra contraseña. Anula el que se le haya dado antes. */
export function createPasswordLink(db: DatabaseSync, accountId: number, now = Date.now()): string {
  const secret = newSecret();
  db.prepare("UPDATE links SET cancelled_at = ? WHERE kind = 'password' AND account_id = ? AND used_at IS NULL AND cancelled_at IS NULL").run(now, accountId);
  db.prepare("INSERT INTO links (hash, kind, account_id, created_at, expires_at) VALUES (?, 'password', ?, ?, ?)")
    .run(secretHash(secret), accountId, now, now + LINK_HOURS * HOUR);
  return `/clave/${secret}`;
}

/** El enlace, o por qué no sirve. Mirarlo no lo gasta. */
export function findLink(db: DatabaseSync, secret: string, kind: LinkKind, now = Date.now()): Link | LinkProblem {
  const row = db.prepare("SELECT * FROM links WHERE hash = ? AND kind = ?").get(secretHash(secret), kind) as LinkRow | undefined;
  if (!row) return "unknown";
  if (row.used_at !== null) return "used";
  if (row.cancelled_at !== null) return "cancelled";
  if (row.expires_at <= now) return "expired";
  return { hash: row.hash, accountId: row.account_id, forAdmin: row.for_admin === 1, expiresAt: row.expires_at };
}

/** Lo da por usado. Va en la misma transacción que lo que se hace con él, después de volver a buscarlo. */
export function spendLink(db: DatabaseSync, { hash }: Link, now = Date.now()) {
  db.prepare("UPDATE links SET used_at = ? WHERE hash = ?").run(now, hash);
}
