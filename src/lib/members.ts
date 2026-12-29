import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { accessChanged } from "./access.ts";
import { INCLUDES, type Permission, type Permissions } from "./permissions.ts";

/** Una cuenta que entra al server, o que se podría sumar. */
export interface Person {
  id: number;
  name: string;
  isAdmin: boolean;
  /** null si todavía no es miembro. */
  can: Permissions | null;
}

/** En qué columna se guarda cada permiso. */
const COLUMNS: Record<Permission, string> = { players: "sees_players", charts: "sees_charts", console: "sees_console", power: "does_power", moderate: "does_moderate", commands: "does_commands" };
const PERMISSIONS = Object.keys(COLUMNS) as Permission[];
/** Las columnas, para leerlas. */
export const MEMBER_COLUMNS = Object.values(COLUMNS).join(", ");

/** Los permisos de un miembro según su renglón, o null si no lo es: ahí las columnas vienen vacías. */
export function readPermissions(row: Record<string, unknown>): Permissions | null {
  if (row[COLUMNS.players] === null) return null;
  const isMarked = (permission: Permission) => row[COLUMNS[permission]] === 1;
  // La versión anterior no conoce lo que se hace: si con ella se sacó lo que incluye, no vale más.
  return Object.fromEntries(PERMISSIONS.map((permission) => [permission, isMarked(permission) && isMarked(INCLUDES[permission] ?? permission)])) as Permissions;
}

/** Todas las cuentas menos la del dueño, en el orden en que se crearon. */
export const listPeople = (db: DatabaseSync, serverId: number): Person[] =>
  (db.prepare(`SELECT accounts.id, name, is_admin, ${MEMBER_COLUMNS} FROM accounts
    LEFT JOIN members ON account_id = accounts.id AND server_id = :server
    WHERE accounts.id != (SELECT owner_id FROM servers WHERE id = :server) ORDER BY accounts.id`).all({ server: serverId }) as unknown as { id: number; name: string; is_admin: 0 | 1 }[])
    .map((row) => ({ id: row.id, name: row.name, isAdmin: row.is_admin === 1, can: readPermissions({ ...row }) }));

/** Suma esa cuenta al server, o le cambia lo que puede si ya estaba. Lo que se marca marca también lo que incluye. */
export function saveMember(db: DatabaseSync, serverId: number, accountId: number, can: Permissions) {
  const values: SQLInputValue[] = PERMISSIONS.map((permission) => Number(can[permission] || PERMISSIONS.some((other) => can[other] && INCLUDES[other] === permission)));
  db.prepare(`INSERT INTO members (server_id, account_id, ${MEMBER_COLUMNS}) VALUES (?, ?${", ?".repeat(values.length)})
    ON CONFLICT DO UPDATE SET ${Object.values(COLUMNS).map((column) => `${column} = excluded.${column}`).join(", ")}`)
    .run(serverId, accountId, ...values);
  accessChanged();
}

export function removeMember(db: DatabaseSync, serverId: number, accountId: number) {
  db.prepare("DELETE FROM members WHERE server_id = ? AND account_id = ?").run(serverId, accountId);
  accessChanged();
}
