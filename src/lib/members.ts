import type { DatabaseSync } from "node:sqlite";
import type { Permission } from "./permissions.ts";

export type Sees = Record<Permission, boolean>;

/** Suma esa cuenta al server, o le cambia lo que ve si ya estaba. */
export function saveMember(db: DatabaseSync, serverId: number, accountId: number, sees: Sees) {
  db.prepare(`INSERT INTO members (server_id, account_id, sees_players, sees_charts, sees_console) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET sees_players = excluded.sees_players, sees_charts = excluded.sees_charts, sees_console = excluded.sees_console`)
    .run(serverId, accountId, Number(sees.players), Number(sees.charts), Number(sees.console));
}
