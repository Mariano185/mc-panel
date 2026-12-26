import type { DatabaseSync } from "node:sqlite";
import { transaction } from "./accounts-db.ts";
import { isAccountName, NAME_HELP, passwordProblem } from "./account-rules.ts";
import { findLink, type LinkProblem, spendLink } from "./links.ts";
import { hashPassword, verifyPassword } from "./password.ts";

export interface Account {
  id: number;
  /** Como lo escribió al crearla. */
  name: string;
  isAdmin: boolean;
}

/** El hash de una contraseña que nadie conoce, para tardar lo mismo cuando el nombre no existe. */
const NOBODY = "scrypt:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** La cuenta de quien entra, o null si algo está mal: no dice qué, para no contar quiénes tienen cuenta. */
export async function findByPassword(db: DatabaseSync, name: string, password: string): Promise<Account | null> {
  const row = db.prepare("SELECT id, name, is_admin, password_hash FROM accounts WHERE name = ?").get(name) as
    | { id: number; name: string; is_admin: number; password_hash: string }
    | undefined;
  const right = await verifyPassword(password, row?.password_hash ?? NOBODY);
  return row && right ? { id: row.id, name: row.name, isAdmin: row.is_admin === 1 } : null;
}

export const hasAdmin = (db: DatabaseSync) => db.prepare("SELECT 1 FROM accounts WHERE is_admin = 1").get() !== undefined;

export type NewAccount = { name: string; password: string };

/** Crea una cuenta con un enlace, que queda gastado. Si algo no sirve no se gasta, y devuelve qué es. */
export async function createAccount(db: DatabaseSync, secret: string, { name, password }: NewAccount): Promise<{ link: LinkProblem } | { error: string } | null> {
  if (!isAccountName(name)) return { error: `Ese nombre no sirve. ${NAME_HELP}` };
  const missing = passwordProblem(password);
  if (missing) return { error: `La contraseña es corta. ${missing}` };
  const before = findLink(db, secret);
  if (typeof before === "string") return { link: before };
  const passwordHash = await hashPassword(password);
  // Mientras se calculaba el hash, otro pudo usar el mismo enlace o elegir el mismo nombre.
  return transaction(db, () => {
    const link = findLink(db, secret);
    if (typeof link === "string") return { link };
    if (db.prepare("SELECT 1 FROM accounts WHERE name = ?").get(name)) return { error: "Ese nombre ya está usado. Elegí otro." };
    db.prepare("INSERT INTO accounts (name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?)").run(name, passwordHash, link.forAdmin ? 1 : 0, Date.now());
    spendLink(db, link);
    return null;
  });
}
