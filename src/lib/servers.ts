import type { DatabaseSync } from "node:sqlite";
import type { Account } from "./account.ts";
import { MEMBER_COLUMNS, readPermissions } from "./members.ts";
import { NOTHING, type Permissions } from "./permissions.ts";

/** Un server, para quien puede entrar. */
export interface Server {
  id: number;
  name: string;
  /** Dónde empiezan las direcciones de sus pantallas. */
  path: string;
  /** Por qué puede entrar esta cuenta. */
  role: "owner" | "member" | "admin";
  /** Qué puede, además de ver el Inicio. */
  can: Permissions;
}

interface ServerRow {
  id: number;
  owner_id: number;
  owner_name: string;
}

const ACCESSIBLE = `SELECT servers.id, owner_id, accounts.name AS owner_name, ${MEMBER_COLUMNS}
  FROM servers JOIN accounts ON accounts.id = owner_id LEFT JOIN members ON server_id = servers.id AND account_id = :account
  WHERE (owner_id = :account OR account_id IS NOT NULL OR :admin)`;

const EVERYTHING: Permissions = { players: true, charts: true, console: true, power: true, moderate: true, commands: true };
/** Lo que puede el admin en cualquier server, para cuidar la máquina. Leer la consola no: tiene lo que escriben todos. */
const ADMIN: Partial<Permissions> = { players: true, charts: true, power: true };

/** Registra el server que ya mira el agente, si todavía no hay ninguno. */
export function registerFirstServer(db: DatabaseSync, ownerId: number) {
  db.prepare("INSERT INTO servers (owner_id, created_at) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM servers)").run(ownerId, Date.now());
}

/** El server con ese número. null si no existe o si esta cuenta no puede entrar: desde afuera, es lo mismo. */
export function findServer(db: DatabaseSync, account: Account, id: string): Server | null {
  if (!/^\d{1,9}$/.test(id)) return null;
  const row = db.prepare(`${ACCESSIBLE} AND servers.id = :id`).get({ ...who(account), id: Number(id) }) as ServerRow | undefined;
  return row ? toServer(row, account) : null;
}

/** Todos los servers a los que puede entrar. */
export const listServers = (db: DatabaseSync, account: Account) =>
  (db.prepare(`${ACCESSIBLE} ORDER BY servers.id`).all(who(account)) as unknown as ServerRow[]).map((row) => toServer(row, account));

const who = ({ id, isAdmin }: Account) => ({ account: id, admin: isAdmin ? 1 : 0 });

function toServer(row: ServerRow, { id, isAdmin }: Account): Server {
  const marked = readPermissions({ ...row });
  const role = row.owner_id === id ? "owner" : marked ? "member" : "admin";
  return { id: row.id, name: `El server de ${row.owner_name}`, path: `/servers/${row.id}`, role, can: role === "owner" ? EVERYTHING : { ...(marked ?? NOTHING), ...(isAdmin && ADMIN) } };
}
