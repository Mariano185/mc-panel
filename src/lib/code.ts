import type { DatabaseSync } from "node:sqlite";
import { matchingStep, newKey } from "./totp.ts";

interface CodeRow {
  code_key: string | null;
  code_on: number;
  code_step: number;
}

const find = (db: DatabaseSync, accountId: number) => db.prepare("SELECT code_key, code_on, code_step FROM accounts WHERE id = ?").get(accountId) as unknown as CodeRow;

/** Empieza a activar el código con una clave nueva. No se pide al entrar hasta confirmar que anda. */
export function startCode(db: DatabaseSync, accountId: number) {
  db.prepare("UPDATE accounts SET code_key = ?, code_step = 0 WHERE id = ? AND code_on = 0").run(newKey(), accountId);
}

/** La clave que se está activando. null si no se empezó, o si ya quedó activada: después no se vuelve a mostrar. */
export function pendingKey(db: DatabaseSync, accountId: number): string | null {
  const { code_key, code_on } = find(db, accountId);
  return code_on ? null : code_key;
}

/** Si ese código es el de ahora y no se usó. Queda usado, y si se estaba activando, activado. */
export function useCode(db: DatabaseSync, accountId: number, code: string, now = Date.now()): boolean {
  const { code_key, code_step } = find(db, accountId);
  const step = code_key && matchingStep(code_key, code, code_step, now);
  if (!step) return false;
  return db.prepare("UPDATE accounts SET code_on = 1, code_step = ? WHERE id = ? AND code_key = ? AND code_step < ?").run(step, accountId, code_key, step).changes === 1;
}

/** Deja de pedirlo al entrar y olvida la clave. */
export function turnOffCode(db: DatabaseSync, accountId: number) {
  db.prepare("UPDATE accounts SET code_key = NULL, code_on = 0 WHERE id = ?").run(accountId);
}
