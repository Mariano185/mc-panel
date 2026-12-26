import type { DatabaseSync } from "node:sqlite";
import { DEMO_PASSWORD_HASH } from "./password.ts";

/** La cuenta que trae la demo. El login dice cómo entrar. */
export const DEMO_OWNER = "MateAmargo";
export const DEMO_PASSWORD = "demo";

export const isDemo = () => process.env.PANEL_DEMO === "true";

/** Llena una base de cuentas recién creada con las de la demo. */
export function addDemoAccounts(db: DatabaseSync) {
  db.prepare("INSERT INTO accounts (name, password_hash, is_admin, created_at) VALUES (?, ?, 1, ?)").run(DEMO_OWNER, DEMO_PASSWORD_HASH, Date.now());
}
