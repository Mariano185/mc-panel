import type { DatabaseSync } from "node:sqlite";
import { accessChanged } from "./access.ts";
import { transaction } from "./accounts-db.ts";
import { closeAll, type Session } from "./session.ts";
import { matchingStep, newKey } from "./totp.ts";

/** Empieza a activar el código con una clave nueva. No se pide al entrar hasta confirmar que anda. */
export function startCode(db: DatabaseSync, { hash, account }: Session) {
  db.prepare("UPDATE accounts SET code_key = ?, code_step = 0, code_session = ? WHERE id = ? AND code_on = 0").run(newKey(), hash, account.id);
}

/** La clave que está activando esta sesión, o null. Ya activada no se vuelve a mostrar, y otra sesión abierta no la ve nunca. */
export function pendingKey(db: DatabaseSync, { hash, account }: Session): string | null {
  const row = db.prepare("SELECT code_key FROM accounts WHERE id = ? AND code_on = 0 AND code_session = ?").get(account.id, hash) as { code_key: string } | undefined;
  return row?.code_key ?? null;
}

/** Activa el código si ese es el de ahora. Cierra las demás sesiones: entraron sin que se lo pidieran. */
export function confirmCode(db: DatabaseSync, session: Session, code: string, now = Date.now()): boolean {
  const key = pendingKey(db, session);
  const step = key && matchingStep(key, code, 0, now);
  if (!step) return false;
  transaction(db, () => {
    db.prepare("UPDATE accounts SET code_on = 1, code_step = ?, code_session = NULL WHERE id = ?").run(step, session.account.id);
    closeAll(db, session.account.id, session);
  });
  accessChanged();
  return true;
}

/** Si ese código es el de ahora y no se usó. Queda usado. */
export function useCode(db: DatabaseSync, accountId: number, code: string, now = Date.now()): boolean {
  const row = db.prepare("SELECT code_key, code_step FROM accounts WHERE id = ? AND code_on = 1").get(accountId) as { code_key: string; code_step: number } | undefined;
  const step = row && matchingStep(row.code_key, code, row.code_step, now);
  if (!step) return false;
  db.prepare("UPDATE accounts SET code_step = ? WHERE id = ?").run(step, accountId);
  return true;
}

/** Deja de pedirlo al entrar y olvida la clave. */
export function turnOffCode(db: DatabaseSync, accountId: number) {
  db.prepare("UPDATE accounts SET code_key = NULL, code_on = 0 WHERE id = ?").run(accountId);
}
