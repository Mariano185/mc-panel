import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const accountsPath = () => process.env.PANEL_ACCOUNTS || "data/accounts.sqlite";

/**
 * Cómo se fue armando la base, de a un paso. Solo se agregan pasos al final, y ninguno saca ni cambia lo que ya había:
 * así, después de volver atrás, la versión anterior sigue entendiendo la base.
 */
const STEPS = [
  `CREATE TABLE accounts (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  ) STRICT`,
  // Un solo admin.
  `CREATE UNIQUE INDEX admin ON accounts (is_admin) WHERE is_admin = 1`,
  // Enlaces de un solo uso. Del valor que llevan se guarda el hash: ni leyendo la base se puede usar uno.
  `CREATE TABLE links (
    hash TEXT PRIMARY KEY, kind TEXT NOT NULL, for_admin INTEGER NOT NULL DEFAULT 0, account_id INTEGER REFERENCES accounts (id),
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, cancelled_at INTEGER
  ) STRICT`,
  // De la cookie también se guarda solo el hash.
  `CREATE TABLE sessions (
    hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts (id), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE servers (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES accounts (id), created_at INTEGER NOT NULL) STRICT`,
  // Para quién es la invitación.
  `ALTER TABLE links ADD COLUMN note TEXT`,
  // Con qué navegador se abrió cada sesión, y cuándo se usó por última vez.
  `ALTER TABLE sessions ADD COLUMN browser TEXT NOT NULL DEFAULT 'Un navegador'`,
  `ALTER TABLE sessions ADD COLUMN seen_at INTEGER NOT NULL DEFAULT 0; UPDATE sessions SET seen_at = created_at`,
  // El código del celular. La clave se guarda tal cual, porque hace falta para calcularlo. `code_step` es el último que se usó.
  `ALTER TABLE accounts ADD COLUMN code_key TEXT`,
  `ALTER TABLE accounts ADD COLUMN code_on INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE accounts ADD COLUMN code_step INTEGER NOT NULL DEFAULT 0`,
  // La sesión que lo está activando: a las demás no se les muestra la clave.
  `ALTER TABLE accounts ADD COLUMN code_session TEXT`,
  // Cuándo usó el panel por última vez. Va acá porque las sesiones se borran al salir.
  `ALTER TABLE accounts ADD COLUMN last_seen_at INTEGER; UPDATE accounts SET last_seen_at = (SELECT MAX(seen_at) FROM sessions WHERE account_id = accounts.id)`,
  // Quién más entra a cada server, y qué ve. El dueño no está acá.
  `CREATE TABLE members (
    server_id INTEGER NOT NULL REFERENCES servers (id), account_id INTEGER NOT NULL REFERENCES accounts (id),
    sees_players INTEGER NOT NULL, sees_charts INTEGER NOT NULL, sees_console INTEGER NOT NULL, PRIMARY KEY (server_id, account_id)
  ) STRICT`,
  // Y qué hace. Arranca sin marcar, también para los que ya estaban.
  `ALTER TABLE members ADD COLUMN does_power INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE members ADD COLUMN does_moderate INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE members ADD COLUMN does_commands INTEGER NOT NULL DEFAULT 0`,
];

/** Abre la base de cuentas, o la crea. Si no se puede usar, falla y dice por qué. */
export function openAccounts(path = accountsPath()): DatabaseSync {
  let db: DatabaseSync | null = null;
  try {
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true });
      // SQLite la crearía con los permisos de siempre, y esta la puede leer solo el panel.
      closeSync(openSync(path, "a", 0o600));
    }
    // Otro proceso puede estar escribiendo, como el comando que da el enlace del admin: se lo espera.
    db = new DatabaseSync(path, { timeout: 5000 });
    const check = db.prepare("PRAGMA quick_check").get() as { quick_check: string };
    if (check.quick_check !== "ok") throw new Error(check.quick_check);
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;");
    transaction(db, () => upgrade(db!));
    return db;
  } catch (error) {
    db?.close();
    throw new Error(`No se puede usar la base de cuentas (${path}): ${(error as Error).message}`);
  }
}

function upgrade(db: DatabaseSync) {
  const { user_version: done } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (const step of STEPS.slice(done)) db.exec(step);
  if (done < STEPS.length) db.exec(`PRAGMA user_version = ${STEPS.length}`);
}

let shared: DatabaseSync | undefined;

/** La base que usa este panel. */
export const accountsDb = () => (shared ??= openAccounts());

/** Hace todo o nada. Nadie más escribe mientras tanto. */
export function transaction<T>(db: DatabaseSync, change: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = change();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
