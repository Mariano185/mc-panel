import type { DatabaseSync } from "node:sqlite";
import { saveMember } from "./members.ts";
import { NOTHING } from "./permissions.ts";
import { registerFirstServer } from "./servers.ts";
import { codeAt, stepAt } from "./totp.ts";

/** Las cuentas que trae la demo, todas con la misma contraseña. El login dice cómo entrar. */
export const DEMO_OWNER = "MateAmargo";
/** Un miembro: ve Jugadores y Gráficos, y puede prender y apagar. */
export const DEMO_MEMBER = "ElZorro";
/** Recién creada: no está en ningún server. */
export const DEMO_NEWCOMER = "TintaRoja";
export const DEMO_PASSWORD = "demo";
/** Su hash, ya calculado para que la demo arranque enseguida. */
const DEMO_PASSWORD_HASH = "scrypt:WJBv-1WM84tk731QEFCFbQ:vHdYUqzPPQSwRIL5TiCuzpKjRjVX6_pvgYiLlVG-xyQ";

/** La clave del código del dueño. No protege nada: la demo muestra el código. */
export const DEMO_KEY = "PANELDEMOPANELDEMOPANELDEMOPANEL";

export const isDemo = () => process.env.PANEL_DEMO === "true";

/** Llena una base de cuentas recién creada con las de la demo. */
export function addDemoAccounts(db: DatabaseSync) {
  const add = (name: string, isAdmin: 0 | 1) =>
    Number(db.prepare("INSERT INTO accounts (name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?)").run(name, DEMO_PASSWORD_HASH, isAdmin, Date.now()).lastInsertRowid);
  const owner = add(DEMO_OWNER, 1);
  db.prepare("UPDATE accounts SET code_key = ?, code_on = 1 WHERE id = ?").run(DEMO_KEY, owner);
  registerFirstServer(db, owner);
  const { id } = db.prepare("SELECT id FROM servers").get() as { id: number };
  saveMember(db, id, add(DEMO_MEMBER, 0), { ...NOTHING, players: true, charts: true, power: true });
  add(DEMO_NEWCOMER, 0);
}

/** El próximo código que le va a servir a esa cuenta, para poder entrar a la demo sin un celular. null si ya se usaron los de este momento. */
export function demoCode(db: DatabaseSync, accountId: number, now = Date.now()): string | null {
  const { code_key, code_step } = db.prepare("SELECT code_key, code_step FROM accounts WHERE id = ?").get(accountId) as { code_key: string; code_step: number };
  const step = Math.max(stepAt(now), code_step + 1);
  return step <= stepAt(now) + 1 ? codeAt(code_key, step) : null;
}
