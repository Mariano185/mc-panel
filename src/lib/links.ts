import type { DatabaseSync } from "node:sqlite";
import { newSecret, secretHash } from "./secret.ts";

const HOUR = 60 * 60 * 1000;
/** Lo que duran los enlaces del admin y los de cambiar la contraseña. */
export const LINK_HOURS = 24;
export const INVITATION_DAYS = 7;

/** Para qué sirve: crear una cuenta, o ponerle otra contraseña a una que ya está. */
type LinkKind = "account" | "password";

/** Cuánto le queda a un enlace, para decirlo después de "vence en". Los días van para abajo: que nadie llegue tarde por creerle. */
export function timeLeft(expiresAt: number, now = Date.now()): string {
  const hours = Math.max(1, Math.ceil((expiresAt - now) / HOUR));
  if (hours >= 48) return `${Math.floor(hours / 24)} días`;
  return hours === 1 ? "1 hora" : `${hours} horas`;
}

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

/** Ni se usó ni se anuló. */
const UNSPENT = "used_at IS NULL AND cancelled_at IS NULL";

interface NewLink {
  kind: LinkKind;
  forAdmin?: boolean;
  accountId?: number | null;
  note?: string | null;
  lifeMs: number;
  now: number;
}

interface LinkRow {
  hash: string;
  account_id: number | null;
  for_admin: number;
  expires_at: number;
  used_at: number | null;
  cancelled_at: number | null;
}

/** Crea un enlace y devuelve el valor al azar que lleva. Es la única vez que se lo puede saber: se guarda solo su hash. */
function createLink(db: DatabaseSync, { kind, forAdmin = false, accountId = null, note = null, lifeMs, now }: NewLink): string {
  const secret = newSecret();
  db.prepare("INSERT INTO links (hash, kind, for_admin, account_id, note, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(secretHash(secret), kind, forAdmin ? 1 : 0, accountId, note, now, now + lifeMs);
  return secret;
}

/** El enlace con el que se crea la cuenta de admin. Anula el que se haya dado antes. Devuelve su dirección, sin el nombre del panel. */
export function createAdminLink(db: DatabaseSync, now = Date.now()): string {
  db.prepare(`UPDATE links SET cancelled_at = ? WHERE for_admin = 1 AND ${UNSPENT}`).run(now);
  return `/invitacion/${createLink(db, { kind: "account", forAdmin: true, lifeMs: LINK_HOURS * HOUR, now })}`;
}

/** Anula el enlace que esa cuenta tenga pendiente para ponerse otra contraseña. */
export function cancelPasswordLink(db: DatabaseSync, accountId: number, now = Date.now()) {
  db.prepare(`UPDATE links SET cancelled_at = ? WHERE kind = 'password' AND account_id = ? AND ${UNSPENT}`).run(now, accountId);
}

/** El enlace con el que esa cuenta se pone otra contraseña. Anula el que se le haya dado antes. */
export function createPasswordLink(db: DatabaseSync, accountId: number, now = Date.now()): string {
  cancelPasswordLink(db, accountId, now);
  return `/clave/${createLink(db, { kind: "password", accountId, lifeMs: LINK_HOURS * HOUR, now })}`;
}

/** Una invitación para que alguien se cree una cuenta. `note` dice para quién es. */
export const createInvitation = (db: DatabaseSync, note: string, now = Date.now()) =>
  `/invitacion/${createLink(db, { kind: "account", note, lifeMs: INVITATION_DAYS * 24 * HOUR, now })}`;

export interface Invitation {
  /** Para poder anularla. Con esto no se la puede usar. */
  id: number;
  note: string;
  expiresAt: number;
}

/** Las invitaciones que todavía se pueden usar, de la más nueva a la más vieja. */
export const openInvitations = (db: DatabaseSync, now = Date.now()) =>
  db.prepare(`SELECT rowid AS id, note, expires_at AS expiresAt FROM links
    WHERE kind = 'account' AND for_admin = 0 AND ${UNSPENT} AND expires_at > ? ORDER BY rowid DESC`).all(now) as unknown as Invitation[];

export function cancelInvitation(db: DatabaseSync, id: number, now = Date.now()) {
  db.prepare(`UPDATE links SET cancelled_at = ? WHERE rowid = ? AND kind = 'account' AND for_admin = 0 AND ${UNSPENT}`).run(now, id);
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
