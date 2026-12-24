import { ActionError } from "./action-error.ts";
import type { GameStatus } from "./game-status.ts";
import type {
  ActivityItem, ActivityKind, ConsoleLine, MetricsSample, Player, ReadOnlyServer, ServerEvent, ServerProblem, ServerState, ServerStatus, Whitelist,
} from "./minecraft-server.ts";
import { addActivity } from "./recent.ts";
import { parseService, type Service } from "./systemd.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Lo que se espera a que el juego conteste por primera vez. */
const START_LIMIT = 5 * MINUTE;
/** Un rato sin contestar es normal, por ejemplo mientras guarda el mundo. */
const SILENCE_LIMIT = 30 * SECOND;
/** Al vencer el tiempo del servicio el sistema lo corta a la fuerza: esto es lo que se espera para verlo. */
const STOP_MARGIN = 5 * SECOND;
/** Si hace más que esto que no se puede mirar, lo último que se vio ya no sirve. */
const STALE_AFTER = 30 * SECOND;

interface Sources {
  /** Lo que contesta `systemctl show` sobre el servicio. */
  showService: () => Promise<string>;
  askGame: () => Promise<GameStatus | null>;
  now?: () => number;
}

interface Situation {
  state: ServerState;
  since: number;
  problem: ServerProblem | null;
}

/** El server de verdad. Solo lo mira: acá no hay nada que lo pueda cambiar. */
export class RealServer implements ReadOnlyServer {
  readonly readOnly = true;
  readonly #sources: Sources;
  readonly #now: () => number;
  readonly #listeners = new Set<(event: ServerEvent) => void>();
  #lookedAt = 0;
  /** null hasta que se mira por primera vez. */
  #situation: Situation | null = null;
  #crashedAt: number | null = null;
  #stopLimitMs: number | null = null;
  /** Lo último que contestó el juego. */
  #game: GameStatus | null = null;
  /** La vez que está prendido ahora, desde que el juego contestó. `activeAt` la distingue de las otras. */
  #run: { activeAt: number | null; since: number; answeredAt: number } | null = null;
  /** Desde cuándo está intentando arrancar, contando todos los intentos. */
  #tryingSince: number | null = null;
  #activity: ActivityItem[] = [];
  #nextActivityId = 1;

  constructor(sources: Sources) {
    this.#sources = sources;
    this.#now = sources.now ?? Date.now;
  }

  /** Mira cómo está el server y avisa lo que haya cambiado. */
  async look() {
    const service = parseService(await this.#sources.showService());
    const game = service.state === "active" ? await this.#sources.askGame() : null;
    this.#lookedAt = this.#now();
    this.#update(service, game);
  }

  async status() {
    if (this.#now() - this.#lookedAt > STALE_AFTER) throw new Error("Hace rato que no se puede consultar a systemd: no se sabe cómo está el server.");
    return this.#status();
  }

  async activity() {
    return [...this.#activity];
  }

  // Para lo que sigue hay que leer el registro y medir el uso, que todavía no se hace.
  async consoleHistory(): Promise<ConsoleLine[]> {
    return [];
  }

  async players(): Promise<Player[]> {
    return [];
  }

  async metricsHistory(): Promise<MetricsSample[]> {
    return [];
  }

  async whitelist(): Promise<Whitelist> {
    throw new ActionError("invalid_state", "Todavía no se puede ver la lista blanca de un server de verdad.");
  }

  subscribe(listener: (event: ServerEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #status(): ServerStatus {
    const { state, since, problem } = this.#situation!;
    return {
      state,
      now: this.#now(),
      since,
      problem,
      crashedAt: this.#crashedAt,
      shutdown: null,
      version: this.#game?.version ?? null,
      playersOnline: state === "running" ? this.#game!.playersOnline : 0,
      maxPlayers: this.#game?.maxPlayers ?? 0,
      memoryLimitMb: null,
      stopLimitMs: this.#stopLimitMs,
      simulated: false,
      readOnly: true,
    };
  }

  #update(service: Service, game: GameStatus | null) {
    const before = this.#situation;
    const statusBefore = before && this.#status();
    const news: [ActivityKind, number][] = [];
    const now = this.#lookedAt;

    const stopping = service.state === "deactivating" && service.requested;
    // Si terminó solo, recién en la próxima mirada se sabe si vuelve: mientras tanto es como si no contestara.
    const active = service.state === "active" || (service.state === "deactivating" && !stopping);
    const sameRun = active && this.#run !== null && this.#run.activeAt === service.activeAt;

    // Prendido, o terminando de apagarse: si dejó de estar así, se cayó o se apagó.
    const wasOn = this.#run !== null || before?.state === "stopping" || before?.problem === "stop_stuck";
    let crashed = false;
    if (wasOn && !sameRun && !stopping) {
      crashed = service.state === "failed" ? !service.timedOut : service.state !== "inactive" && service.revived;
      if (crashed) news.push(["crashed", service.endedAt ?? now]);
      else if (service.state !== "failed") news.push(["stopped", service.offAt ?? now]);
    }
    // Si se rindió después de una caída, el aviso queda.
    if (stopping || service.state === "inactive" || (service.state === "failed" && service.timedOut)) this.#crashedAt = null;
    else if (service.revived || crashed) this.#crashedAt = service.endedAt;
    else if (service.state !== "failed") this.#crashedAt = null;

    if (game) {
      this.#game = game;
      const since = sameRun ? this.#run!.since : before ? now : (service.activeAt ?? now);
      this.#run = { activeAt: service.activeAt, since, answeredAt: now };
      if (before && !sameRun) news.push(["started", now]);
    } else if (!sameRun) this.#run = null;

    // Lo que espera systemd cuenta dos veces: para el programa que lo apaga y, si no alcanza, para el proceso.
    this.#stopLimitMs = service.stopTimeoutMs === null ? null : 2 * service.stopTimeoutMs;
    this.#situation = this.#judge(service, stopping, active);
    const { problem, since } = this.#situation;
    if (before && problem && problem !== before.problem) news.push([problem, since]);

    const status = this.#status();
    if (!statusBefore || JSON.stringify(status) !== JSON.stringify({ ...statusBefore, now: status.now })) this.#emit({ type: "status", status });
    for (const [kind, at] of news) this.#record(kind, at);
  }

  /** El estado que corresponde a lo que se acaba de ver. */
  #judge(service: Service, stopping: boolean, active: boolean): Situation {
    const now = this.#lookedAt;
    const as = (state: ServerState, since: number | null, problem: ServerProblem | null = null): Situation => {
      const before = this.#situation;
      const same = before?.state === state && before.problem === problem;
      return { state, since: since ?? (same ? before.since : now), problem };
    };
    if (service.state === "inactive") return as("stopped", service.offAt);
    if (service.state === "failed") return as("problem", service.offAt, service.timedOut ? "stop_forced" : "start_failed");
    if (stopping) {
      const late = service.endedAt !== null && this.#stopLimitMs !== null ? service.endedAt + this.#stopLimitMs : Infinity;
      return now > late + STOP_MARGIN ? as("problem", late, "stop_stuck") : as("stopping", service.endedAt);
    }
    if (active && this.#run) {
      const { since, answeredAt } = this.#run;
      return now - answeredAt > SILENCE_LIMIT ? as("problem", answeredAt, "not_responding") : as("running", since);
    }
    const firstTry = service.revived ? this.#tryingSince : null;
    this.#tryingSince = firstTry ?? service.startedAt ?? now;
    const late = this.#tryingSince + START_LIMIT;
    if (now <= late) return as("starting", this.#tryingSince);
    // Prendido hace rato no es lo mismo que cortarse en cada intento.
    const staysUp = active && service.activeAt !== null && now - service.activeAt > START_LIMIT;
    return as("problem", late, staysUp ? "not_responding" : "start_failed");
  }

  #record(kind: ActivityKind, at: number) {
    const item: ActivityItem = { id: this.#nextActivityId++, at, kind };
    this.#activity = addActivity(this.#activity, item);
    this.#emit({ type: "activity", item });
  }

  #emit(event: ServerEvent) {
    for (const listener of this.#listeners) listener(event);
  }
}
