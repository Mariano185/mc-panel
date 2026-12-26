import type { DatabaseSync } from "node:sqlite";
import { accessChanged } from "./access.ts";
import type { Permission } from "./permissions.ts";

export type Sees = Record<Permission, boolean>;

/** Una cuenta que entra al server, o que se podría sumar. */
export interface Person {
  id: number;
  name: string;
  /** null si todavía no es miembro. */
  sees: Sees | null;
}

interface PersonRow {
  id: number;
  name: string;
  sees_players: number | null;
  sees_charts: number | null;
  sees_console: number | null;
}

/** Todas las cuentas menos la del dueño, en el orden en que se crearon. */
export const listPeople = (db: DatabaseSync, serverId: number): Person[] =>
  (db.prepare(`SELECT accounts.id, name, sees_players, sees_charts, sees_console FROM accounts
    LEFT JOIN members ON account_id = accounts.id AND server_id = :server
    WHERE accounts.id != (SELECT owner_id FROM servers WHERE id = :server) ORDER BY accounts.id`).all({ server: serverId }) as unknown as PersonRow[])
    .map(({ id, name, sees_players, sees_charts, sees_console }) => ({
      id, name, sees: sees_players === null ? null : { players: sees_players === 1, charts: sees_charts === 1, console: sees_console === 1 },
    }));

/** Suma esa cuenta al server, o le cambia lo que ve si ya estaba. */
export function saveMember(db: DatabaseSync, serverId: number, accountId: number, sees: Sees) {
  db.prepare(`INSERT INTO members (server_id, account_id, sees_players, sees_charts, sees_console) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET sees_players = excluded.sees_players, sees_charts = excluded.sees_charts, sees_console = excluded.sees_console`)
    .run(serverId, accountId, Number(sees.players), Number(sees.charts), Number(sees.console));
  accessChanged();
}

export function removeMember(db: DatabaseSync, serverId: number, accountId: number) {
  db.prepare("DELETE FROM members WHERE server_id = ? AND account_id = ?").run(serverId, accountId);
  accessChanged();
}
