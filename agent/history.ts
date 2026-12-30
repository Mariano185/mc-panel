import { DatabaseSync } from "node:sqlite";
import type { CheatNote } from "./cheat-notes.ts";
import type { ActivityItem, ActivityKind, Cheat, MetricsSample } from "./minecraft-server.ts";
import { RANGE_LENGTH } from "./ranges.ts";
import { nextId } from "./recent.ts";

const MINUTE = 60_000;
/** Lo que se guarda: 30 días de muestras por minuto son unas 43.000 filas, pocos megas. */
const KEEP_MS = RANGE_LENGTH["30d"];

/** Un problema con la base del historial. El agente sigue andando sin ella. */
export class HistoryError extends Error {}

const readError = (error: unknown) => new HistoryError(`No se puede leer el historial: ${(error as Error).message}`);

/** Lo que se avisa cuando la base no anda. */
export const WITHOUT_HISTORY = "El agente sigue, sin guardar el historial de uso la bitácora ni las trampas.";

/**
 * El historial de uso, la bitácora y las trampas, en el SQLite que trae Node. Una muestra por minuto, con los peores valores
 * del minuto. Lo que tiene más de 30 días se borra solo, menos las trampas, que no se borran nunca. El chat no se guarda.
 */
export class History {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  private constructor(db: DatabaseSync, now: () => number) {
    this.#db = db;
    this.#now = now;
  }

  /** Abre la base, o la crea. Si está dañada no la toca: falla, para que el agente siga sin historial. */
  static open(path: string, now: () => number = Date.now): History {
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(path);
      const check = db.prepare("PRAGMA quick_check").get() as { quick_check: string };
      if (check.quick_check !== "ok") throw new Error(check.quick_check);
      // Con WAL y escritura completa, un corte de luz puede perder la última muestra, pero no daña la base.
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA journal_size_limit = 4194304;");
      db.exec(`
        CREATE TABLE IF NOT EXISTS samples (at INTEGER PRIMARY KEY, tps REAL, memory_mb INTEGER NOT NULL, cpu_percent REAL NOT NULL, players INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, player TEXT);
        CREATE INDEX IF NOT EXISTS activity_at ON activity (at);
        -- Lo que se hizo desde el panel va aparte, con los números de la misma cuenta: la versión 0.2.0 no lo entiende, y así puede volver a usar la base.
        CREATE TABLE IF NOT EXISTS panel_actions (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, account TEXT NOT NULL, detail TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS panel_actions_at ON panel_actions (at);
        CREATE TABLE IF NOT EXISTS cheats (id INTEGER PRIMARY KEY, uuid TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, player TEXT NOT NULL, detail TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS plugin_starts (at INTEGER PRIMARY KEY);
      `);
      const history = new History(db, now);
      history.#separateIds();
      return history;
    } catch (error) {
      db?.close();
      throw new HistoryError(`No se puede usar la base del historial (${path}): ${(error as Error).message}`);
    }
  }

  /**
   * Guarda la muestra de un minuto y borra lo que ya tiene más de 30 días. Si el minuto ya estaba, por ejemplo porque
   * el agente se reinició en el medio, se queda con los peores valores de los dos.
   */
  addMinute({ at, tps, memoryMb, cpuPercent, players }: MetricsSample) {
    this.#write(() => {
      this.#db
        .prepare(`
          INSERT INTO samples VALUES (?, ?, ?, ?, ?) ON CONFLICT (at) DO UPDATE SET
            tps = CASE WHEN tps IS NULL THEN excluded.tps WHEN excluded.tps IS NULL THEN tps ELSE MIN(tps, excluded.tps) END,
            memory_mb = MAX(memory_mb, excluded.memory_mb), cpu_percent = MAX(cpu_percent, excluded.cpu_percent), players = MAX(players, excluded.players)
        `)
        .run(at, tps, memoryMb, cpuPercent, players);
      const old = this.#now() - KEEP_MS;
      this.#db.prepare("DELETE FROM samples WHERE at < ?").run(old);
      this.#db.prepare("DELETE FROM activity WHERE at < ?").run(old);
      this.#db.prepare("DELETE FROM panel_actions WHERE at < ?").run(old);
    });
  }

  addActivity(item: ActivityItem) {
    this.#write(() => this.#insertActivity(item));
  }

  #insertActivity({ id, at, kind, by, ...detail }: ActivityItem) {
    if (by === undefined) this.#db.prepare("INSERT OR REPLACE INTO activity VALUES (?, ?, ?, ?)").run(id, at, kind, detail.player ?? null);
    else this.#db.prepare("INSERT OR REPLACE INTO panel_actions VALUES (?, ?, ?, ?, ?)").run(id, at, kind, by, JSON.stringify(detail));
  }

  /**
   * Si se volvió un tiempo a la versión 0.2.0, numeró lo suyo sin saber de lo que no conoce: pudo repetir un número o ponerlo antes.
   * Se numera todo otra vez, por la hora. Un minuto de diferencia no cuenta: la hora de una línea del registro llega un poco atrasada.
   */
  #separateIds() {
    const mixedUp = this.#db.prepare(`
      WITH every AS (SELECT id, at, 0 AS panel FROM activity UNION ALL SELECT id, at, 1 FROM panel_actions),
        pairs AS (SELECT id, at, panel, LAG(id) OVER both AS id_before, LAG(at) OVER both AS at_before, LAG(panel) OVER both AS panel_before FROM every WINDOW both AS (ORDER BY id, at))
      SELECT 1 FROM pairs WHERE id = id_before OR (panel != panel_before AND at < at_before - ${MINUTE}) LIMIT 1
    `).get();
    if (!mixedUp) return;
    const items = [...this.activity()].reverse().sort((a, b) => a.at - b.at);
    this.#write(() => {
      this.#db.exec("DELETE FROM activity; DELETE FROM panel_actions;");
      let last = 0;
      for (const item of items) this.#insertActivity({ ...item, id: (last = nextId(last, item.at)) });
    });
  }

  /**
   * Los minutos guardados desde un momento, del más viejo al más nuevo. Donde no hubo muestras no hay nada. Se leen de a
   * uno, a medida que se recorren: en 30 días son 43.000, y juntarlos primero en una lista tarda el doble.
   */
  *minutes(from: number): Generator<MetricsSample, void> {
    try {
      const query = this.#db.prepare("SELECT at, tps, memory_mb, cpu_percent, players FROM samples WHERE at >= ? ORDER BY at");
      // Como listas se leen en la mitad del tiempo que como objetos.
      query.setReturnArrays(true);
      const rows = query.iterate(from) as unknown as Iterable<[number, number | null, number, number, number]>;
      for (const [at, tps, memoryMb, cpuPercent, players] of rows) yield { at, tps, memoryMb, cpuPercent, players, span: MINUTE };
    } catch (error) {
      throw readError(error);
    }
  }

  /** El primer minuto guardado, o null si no hay ninguno. */
  since(): number | null {
    return this.#read(() => this.#db.prepare("SELECT MIN(at) AS at FROM samples").get() as { at: number | null }).at;
  }

  /** Lo que fue pasando, de lo más nuevo a lo más viejo. Se lee de a uno, a medida que se recorre. */
  *activity(): Generator<ActivityItem, void> {
    try {
      const rows = this.#db.prepare(`
        SELECT id, at, kind, player, NULL AS account, NULL AS detail FROM activity
        UNION ALL SELECT id, at, kind, NULL, account, detail FROM panel_actions ORDER BY id DESC
      `).iterate() as Iterable<{ id: number; at: number; kind: ActivityKind; player: string | null; account: string | null; detail: string | null }>;
      for (const { player, account, detail, ...item } of rows) {
        if (account !== null) yield { ...item, by: account, ...(JSON.parse(detail!) as Pick<ActivityItem, "player" | "withIp" | "command" | "secret">) };
        else yield { ...item, ...(player !== null && { player }) };
      }
    } catch (error) {
      throw readError(error);
    }
  }

  /** Copia lo que anotó el plugin, si no lo tenía. Las trampas no se borran nunca. Devuelve las nuevas. */
  addCheats(notes: CheatNote[]): Cheat[] {
    const added: Cheat[] = [];
    this.#write(() => {
      const known = this.#db.prepare("SELECT 1 FROM cheats WHERE uuid = ?");
      const insert = this.#db.prepare("INSERT INTO cheats VALUES (?, ?, ?, ?, ?)");
      let { last } = this.#db.prepare("SELECT COALESCE(MAX(id), 0) AS last FROM cheats").get() as { last: number };
      for (const { uuid, at, started, cheat } of notes) {
        if (started) this.#db.prepare("INSERT OR IGNORE INTO plugin_starts VALUES (?)").run(at);
        if (!cheat || known.get(uuid)) continue;
        const { player, ...detail } = cheat;
        // Sin jugador, si salió de la consola. La columna no puede quedar vacía: es la de la versión 0.2.0.
        insert.run(++last, uuid, at, player ?? "", JSON.stringify(detail));
        added.push({ id: last, at, ...cheat });
      }
    });
    return added;
  }

  /** Cuándo arrancó el plugin por última vez, o null si nunca. */
  pluginStartedAt(): number | null {
    return this.#read(() => this.#db.prepare("SELECT MAX(at) AS at FROM plugin_starts").get() as { at: number | null }).at;
  }

  /** Todas las trampas, de la más nueva a la más vieja. Se leen de a una, a medida que se recorren. */
  *cheats(): Generator<Cheat, void> {
    try {
      const rows = this.#db.prepare("SELECT id, at, player, detail FROM cheats ORDER BY id DESC").iterate() as Iterable<{ id: number; at: number; player: string; detail: string }>;
      for (const { player, detail, ...cheat } of rows) yield { ...cheat, ...(player !== "" && { player }), ...JSON.parse(detail) } as Cheat;
    } catch (error) {
      throw readError(error);
    }
  }

  close() {
    if (this.#db.isOpen) this.#db.close();
  }

  #write(change: () => void) {
    try {
      this.#db.exec("BEGIN");
      change();
      this.#db.exec("COMMIT");
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw new HistoryError(`No se puede guardar el historial: ${(error as Error).message}`);
    }
  }

  #read<T>(query: () => T): T {
    try {
      return query();
    } catch (error) {
      throw readError(error);
    }
  }
}
