import { Docker } from "./docker.ts";
import type { Service } from "./service.ts";

/** Lo que puede tardar en guardar el mundo antes de decir que el apagado no termina. */
const STOP_LIMIT_MS = 3 * 60_000;
/** Los códigos con los que termina un server que cerró bien: solo, o porque se lo pidieron (143 es lo que da Java). */
const CLOSED_WELL = [0, 143];
/** El sistema lo cortó de golpe. */
const KILLED = 137;

/** Lo que se usa de lo que contesta Docker sobre un contenedor. */
interface Inspected {
  Id: string;
  RestartCount: number;
  State: { Status: string; ExitCode: number; OOMKilled: boolean; StartedAt: string; FinishedAt: string };
}

/** El contenedor donde corre el server. */
export class ServerContainer {
  readonly #docker: Docker;
  readonly #name: string;

  constructor({ socketPath, name, timeoutMs }: { socketPath: string; name: string; timeoutMs?: number }) {
    this.#docker = new Docker(socketPath, timeoutMs);
    this.#name = name;
  }

  /** Cómo está. Ante algo que no se entiende falla: es preferible no saber a mostrar un estado inventado. */
  async look(): Promise<Service> {
    const found = await this.#docker.get(`/containers/${encodeURIComponent(this.#name)}/json`);
    if (found === null) return { ...OFF, offAt: null };
    const { Id: id, RestartCount: restarts, State } = checked(found);
    const [startedAt, finishedAt] = [parseTime(State.StartedAt), parseTime(State.FinishedAt)];
    const service: Service = { ...OFF, revived: restarts > 0, startedAt, activeAt: startedAt, endedAt: finishedAt, offAt: finishedAt };
    switch (State.Status) {
      case "running":
      case "paused":
        return { ...service, state: "active", usageOf: id };
      // Se cortó, y Docker espera un poco antes de volver a prenderlo.
      case "restarting":
        return { ...service, state: "activating", startedAt: finishedAt };
      case "created":
      case "removing":
        return service;
      case "exited":
      case "dead": {
        if (CLOSED_WELL.includes(State.ExitCode)) return service;
        return { ...service, state: "failed", timedOut: State.ExitCode === KILLED && !State.OOMKilled };
      }
      default:
        return misunderstood(State.Status);
    }
  }

}

const OFF: Service = { state: "inactive", requested: false, revived: false, timedOut: false, startedAt: null, activeAt: null, endedAt: null, offAt: null, stopLimitMs: STOP_LIMIT_MS, usageOf: null };

function misunderstood(what: string): never {
  throw new Error(`No se entiende lo que contestó Docker: ${what}`);
}

function checked(found: unknown): Inspected {
  const { Id, RestartCount, State } = (found ?? {}) as Partial<Inspected>;
  if (typeof Id !== "string" || typeof RestartCount !== "number" || typeof State?.Status !== "string" || typeof State.ExitCode !== "number") return misunderstood("falta el estado del contenedor.");
  return found as Inspected;
}

/** Docker escribe el año 1 cuando todavía no pasó. */
function parseTime(text: string): number | null {
  if (text.startsWith("0001-")) return null;
  const at = Date.parse(text);
  return Number.isNaN(at) ? misunderstood(`hora ${text}`) : at;
}
