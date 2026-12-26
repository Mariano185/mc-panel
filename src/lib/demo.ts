import type { DatabaseSync } from "node:sqlite";
import { registerFirstServer } from "./servers.ts";

/** La cuenta que trae la demo. El login dice cómo entrar. */
export const DEMO_OWNER = "MateAmargo";
export const DEMO_PASSWORD = "demo";
/** Su hash, ya calculado para que la demo arranque enseguida. */
const DEMO_PASSWORD_HASH = "scrypt:WJBv-1WM84tk731QEFCFbQ:vHdYUqzPPQSwRIL5TiCuzpKjRjVX6_pvgYiLlVG-xyQ";

export const isDemo = () => process.env.PANEL_DEMO === "true";

/** Llena una base de cuentas recién creada con las de la demo. */
export function addDemoAccounts(db: DatabaseSync) {
  const { lastInsertRowid } = db.prepare("INSERT INTO accounts (name, password_hash, is_admin, created_at) VALUES (?, ?, 1, ?)").run(DEMO_OWNER, DEMO_PASSWORD_HASH, Date.now());
  registerFirstServer(db, Number(lastInsertRowid));
}
