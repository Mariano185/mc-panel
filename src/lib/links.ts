import type { DatabaseSync } from "node:sqlite";
import { newSecret, secretHash } from "./secret.ts";

const HOUR = 60 * 60 * 1000;
export const ADMIN_LINK_HOURS = 24;

/** Por qué un enlace no sirve. */
export type LinkProblem = "unknown" | "used" | "expired" | "cancelled";

export const LINK_PROBLEMS: Record<LinkProblem, string> = {
  unknown: "No existe. Fijate si lo copiaste entero.",
  used: "Este enlace ya se usó, y sirve una sola vez. Si te hace falta, pedí otro.",
  expired: "Este enlace venció. Pedí otro.",
  cancelled: "Este enlace se anuló. Pedí otro.",
};

/** Un enlace para crear una cuenta. */
export interface Link {
  hash: string;
  forAdmin: boolean;
  expiresAt: number;
}

interface LinkRow {
  hash: string;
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
    .run(secretHash(secret), now, now + ADMIN_LINK_HOURS * HOUR);
  return `/invitacion/${secret}`;
}

/** El enlace, o por qué no sirve. Mirarlo no lo gasta. */
export function findLink(db: DatabaseSync, secret: string, now = Date.now()): Link | LinkProblem {
  const row = db.prepare("SELECT * FROM links WHERE hash = ? AND kind = 'account'").get(secretHash(secret)) as LinkRow | undefined;
  if (!row) return "unknown";
  if (row.used_at !== null) return "used";
  if (row.cancelled_at !== null) return "cancelled";
  if (row.expires_at <= now) return "expired";
  return { hash: row.hash, forAdmin: row.for_admin === 1, expiresAt: row.expires_at };
}

/** Lo da por usado. Va en la misma transacción que lo que se hace con él, después de volver a buscarlo. */
export function spendLink(db: DatabaseSync, { hash }: Link, now = Date.now()) {
  db.prepare("UPDATE links SET used_at = ? WHERE hash = ?").run(now, hash);
}
