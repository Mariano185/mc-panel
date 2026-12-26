import type { DatabaseSync } from "node:sqlite";
import { registerFirstServer } from "./servers.ts";

/** Las cuentas que trae la demo, todas con la misma contraseña. El login dice cómo entrar. */
export const DEMO_OWNER = "MateAmargo";
/** Recién creada: no está en ningún server. */
export const DEMO_NEWCOMER = "TintaRoja";
export const DEMO_PASSWORD = "demo";
/** Su hash, ya calculado para que la demo arranque enseguida. */
const DEMO_PASSWORD_HASH = "scrypt:WJBv-1WM84tk731QEFCFbQ:vHdYUqzPPQSwRIL5TiCuzpKjRjVX6_pvgYiLlVG-xyQ";

export const isDemo = () => process.env.PANEL_DEMO === "true";

/** Llena una base de cuentas recién creada con las de la demo. */
export function addDemoAccounts(db: DatabaseSync) {
  const add = (name: string, isAdmin: 0 | 1) =>
    Number(db.prepare("INSERT INTO accounts (name, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?)").run(name, DEMO_PASSWORD_HASH, isAdmin, Date.now()).lastInsertRowid);
  registerFirstServer(db, add(DEMO_OWNER, 1));
  add(DEMO_NEWCOMER, 0);
}
