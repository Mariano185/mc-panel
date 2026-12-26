import type { DatabaseSync } from "node:sqlite";
import { accessChanged } from "./access.ts";
import { type Account, ACCOUNT_COLUMNS, type AccountRow, toAccount } from "./account.ts";
import { transaction } from "./accounts-db.ts";
import { isAccountName, NAME_HELP, passwordProblem } from "./account-rules.ts";
import { turnOffCode } from "./code.ts";
import { cancelPasswordLink, findLink, type LinkProblem, spendLink } from "./links.ts";
import { hashPassword, verifyPassword } from "./password.ts";
import { registerFirstServer } from "./servers.ts";
import { closeAll, isOpen, type Session } from "./session.ts";

/** El hash de una contraseña que nadie conoce, para tardar lo mismo cuando el nombre no existe. */
const NOBODY = "scrypt:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** La cuenta de quien entra, o null si algo está mal: no dice qué, para no contar quiénes tienen cuenta. */
export async function findByPassword(db: DatabaseSync, name: string, password: string): Promise<Account | null> {
  const find = () => db.prepare(`SELECT ${ACCOUNT_COLUMNS}, password_hash FROM accounts WHERE name = ?`).get(name) as
    | (AccountRow & { password_hash: string })
    | undefined;
  const row = find();
  const right = await verifyPassword(password, row?.password_hash ?? NOBODY);
  // Mientras se la revisaba, la contraseña pudo cambiar, y la vieja ya no sirve. O se pudo activar el código, y hay que pedirlo.
  const latest = find();
  return row && right && latest?.password_hash === row.password_hash ? toAccount(latest) : null;
}

/** El número de la cuenta de admin, si ya se creó. */
export const findAdmin = (db: DatabaseSync) => (db.prepare("SELECT id FROM accounts WHERE is_admin = 1").get() as { id: number } | undefined)?.id;

/** Todas las cuentas, en el orden en que se crearon, y cuándo usó el panel cada una. */
export const listAccounts = (db: DatabaseSync): (Account & { seenAt: number | null })[] =>
  (db.prepare(`SELECT ${ACCOUNT_COLUMNS}, last_seen_at FROM accounts ORDER BY id`).all() as unknown as (AccountRow & { last_seen_at: number | null })[])
    .map((row) => ({ ...toAccount(row), seenAt: row.last_seen_at }));

/** El hash de su contraseña, para saber si cambió. */
export const passwordHashOf = (db: DatabaseSync, id: number) => (db.prepare("SELECT password_hash FROM accounts WHERE id = ?").get(id) as { password_hash: string }).password_hash;

/** El nombre de una cuenta que existe. */
export const accountName = (db: DatabaseSync, id: number) => (db.prepare("SELECT name FROM accounts WHERE id = ?").get(id) as { name: string }).name;

/** El enlace no sirve, o lo que se escribió no sirve. */
type Failure = { link: LinkProblem } | { error: string };

export type NewAccount = { name: string; password: string };

/** Crea una cuenta con un enlace, que queda gastado, y devuelve su número. Si algo no sirve no se gasta, y devuelve qué es. */
export async function createAccount(db: DatabaseSync, secret: string, { name, password }: NewAccount): Promise<Failure | { accountId: number }> {
  if (!isAccountName(name)) return { error: `Ese nombre no sirve. ${NAME_HELP}` };
  const missing = passwordProblem(password);
  if (missing) return { error: `La contraseña es corta. ${missing}` };
  const before = findLink(db, secret, "account");
  if (typeof before === "string") return { link: before };
  const passwordHash = await hashPassword(password);
  // Mientras se calculaba el hash, otro pudo usar el mismo enlace o elegir el mismo nombre.
  return transaction(db, () => {
    const link = findLink(db, secret, "account");
    if (typeof link === "string") return { link };
    if (db.prepare("SELECT 1 FROM accounts WHERE name = ?").get(name)) return { error: "Ese nombre ya está usado. Elegí otro." };
    const { lastInsertRowid } = db.prepare("INSERT INTO accounts (name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?)").run(name, passwordHash, link.forAdmin ? 1 : 0, Date.now());
    const accountId = Number(lastInsertRowid);
    if (link.forAdmin) registerFirstServer(db, accountId);
    spendLink(db, link);
    return { accountId };
  });
}

/** Cambia la contraseña con un enlace, que queda gastado. Cierra las sesiones de esa cuenta y apaga su código: puede haber perdido el celular. */
export async function resetPassword(db: DatabaseSync, secret: string, password: string): Promise<Failure | null> {
  const missing = passwordProblem(password);
  if (missing) return { error: `La contraseña es corta. ${missing}` };
  const before = findLink(db, secret, "password");
  if (typeof before === "string") return { link: before };
  const passwordHash = await hashPassword(password);
  const failure = transaction(db, () => {
    const link = findLink(db, secret, "password");
    if (typeof link === "string") return { link };
    db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").run(passwordHash, link.accountId);
    closeAll(db, link.accountId!);
    turnOffCode(db, link.accountId!);
    spendLink(db, link);
    return null;
  });
  accessChanged();
  return failure;
}

/** Cambia la contraseña de quien ya entró y cierra sus demás sesiones. Devuelve qué está mal, o null si la cambió. */
export async function changePassword(db: DatabaseSync, session: Session, current: string, next: string): Promise<string | null> {
  const account = await findByPassword(db, session.account.name, current);
  if (!account) return "La contraseña de ahora no es esa.";
  const passwordHash = await hashPassword(next);
  const changed = transaction(db, () => {
    // Si otro cambió la contraseña mientras tanto, cerró esta sesión: vale la suya.
    if (!isOpen(db, session)) return false;
    db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").run(passwordHash, account.id);
    closeAll(db, account.id, session);
    // Quien la cambia porque se la robaron no puede dejar abierta otra puerta.
    cancelPasswordLink(db, account.id);
    return true;
  });
  accessChanged();
  return changed ? null : "Esta sesión se cerró mientras tanto. Volvé a entrar.";
}
