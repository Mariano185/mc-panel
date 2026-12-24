import { DatabaseSync } from "node:sqlite";
import type { ActivityItem, ActivityKind, MetricsRange, MetricsSample } from "./minecraft-server.ts";
import { RANGE_LENGTH, RANGE_STEP } from "./ranges.ts";

const MINUTE = 60_000;
/** Lo que se guarda: 30 días de muestras por minuto son unas 43.000 filas, pocos megas. */
const KEEP_MS = RANGE_LENGTH["30d"];

/** Un problema con la base del historial. El agente sigue andando sin ella. */
export class HistoryError extends Error {}

/** Lo que se avisa cuando la base no anda. */
export const WITHOUT_HISTORY = "El agente sigue, sin guardar el historial de uso ni la actividad.";

/**
 * El historial de uso y la actividad, en el SQLite que trae Node. Una muestra por minuto, con los peores valores
 * del minuto. Lo que tiene más de 30 días se borra solo. El chat no se guarda.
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
      `);
      return new History(db, now);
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
    });
  }

  addActivity({ id, at, kind, player }: ActivityItem) {
    this.#write(() => this.#db.prepare("INSERT OR REPLACE INTO activity VALUES (?, ?, ?, ?)").run(id, at, kind, player ?? null));
  }

  /**
   * Las muestras de un período, de la más vieja a la más nueva. Cada punto resume un tramo y conserva los peores
   * valores: el TPS más bajo y lo más alto de lo demás. Donde no hubo muestras queda un hueco.
   */
  samples(range: MetricsRange): MetricsSample[] {
    const step = range === "1h" ? MINUTE : RANGE_STEP[range];
    // Node pasa los números como decimales: el paso se convierte a entero para que los tramos se agrupen.
    const rows = this.#read(() =>
      this.#db
        .prepare(`
          SELECT at - at % CAST(:step AS INTEGER) AS at, MIN(tps) AS tps, MAX(memory_mb) AS memoryMb, MAX(cpu_percent) AS cpuPercent, MAX(players) AS players
          FROM samples WHERE at >= :from GROUP BY 1 ORDER BY 1
        `)
        .all({ step, from: this.#now() - RANGE_LENGTH[range] }),
    ) as unknown as Omit<MetricsSample, "span">[];
    return rows.map((row) => ({ ...row, span: step }));
  }

  /** Lo último que pasó, de lo más viejo a lo más nuevo. */
  activity(limit: number): ActivityItem[] {
    const rows = this.#read(() => this.#db.prepare("SELECT id, at, kind, player FROM activity ORDER BY id DESC LIMIT ?").all(limit)) as {
      id: number; at: number; kind: ActivityKind; player: string | null;
    }[];
    return rows.reverse().map(({ player, ...item }) => ({ ...item, ...(player !== null && { player }) }));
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
      throw new HistoryError(`No se puede leer el historial: ${(error as Error).message}`);
    }
  }
}
