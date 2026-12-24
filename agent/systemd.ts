import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** Lo que systemd sabe del servicio. Las horas van en milisegundos, o null si systemd no las tiene. */
export interface Service {
  state: "active" | "activating" | "deactivating" | "inactive" | "failed";
  /** Si lo que está haciendo se lo pidió alguien. Cuando el proceso termina solo, nadie lo pidió. */
  requested: boolean;
  /** Se cortó solo, y el sistema lo volvió a prender o está por hacerlo. Se borra al apagarlo o reiniciarlo a mano. */
  revived: boolean;
  /** Si la última vez no terminó a tiempo y el sistema lo cortó a la fuerza. */
  timedOut: boolean;
  startedAt: number | null;
  activeAt: number | null;
  endedAt: number | null;
  offAt: number | null;
  /** Lo que espera systemd en cada paso de un apagado, o null si espera para siempre. */
  stopTimeoutMs: number | null;
  /** Dónde están sus procesos en el árbol de grupos de control (cgroup), o null si no está corriendo. */
  controlGroup: string | null;
}

const PROPERTIES = [
  "LoadState", "ActiveState", "SubState", "Job", "Result", "ExecMainStatus", "NRestarts",
  "InactiveExitTimestamp", "ActiveEnterTimestamp", "ActiveExitTimestamp", "InactiveEnterTimestamp", "TimeoutStopUSec",
] as const;
/** Las que pueden faltar: los ejemplos de los tests son salidas verdaderas, de antes de que se pidieran. */
const OPTIONAL = ["ControlGroup"] as const;
type Properties = Record<(typeof PROPERTIES)[number], string> & Partial<Record<(typeof OPTIONAL)[number], string>>;

const STATES: Record<string, Service["state"]> = {
  active: "active",
  reloading: "active",
  activating: "activating",
  deactivating: "deactivating",
  inactive: "inactive",
  failed: "failed",
};

/** Java termina con este código cuando le piden que cierre y cierra bien, y systemd lo toma como una falla. */
const CLOSED_WHEN_ASKED = "143";

const UNITS: Record<string, number> = { us: 0.001, ms: 1, s: 1000, min: 60_000, h: 3_600_000, d: 86_400_000 };

const run = promisify(execFile);

/** Consulta el servicio. `show` solo lee, y no hacen falta permisos especiales. */
export async function showService(service: string): Promise<string> {
  const { stdout } = await run("systemctl", ["show", "--timestamp=unix", `--property=${[...PROPERTIES, ...OPTIONAL].join(",")}`, "--", service], { timeout: 5000 });
  return stdout;
}

/** Ante algo que no se entiende falla: es preferible no saber a mostrar un estado inventado. */
export function parseService(output: string): Service {
  const properties = parseProperties(output);
  if (properties.LoadState === "not-found") throw new Error("El servicio no existe.");
  const state = STATES[properties.ActiveState] ?? misunderstood("ActiveState", properties.ActiveState);
  return {
    state: state === "failed" && properties.ExecMainStatus === CLOSED_WHEN_ASKED ? "inactive" : state,
    requested: properties.Job !== "",
    revived: properties.SubState.startsWith("auto-restart") || Number(properties.NRestarts) > 0,
    timedOut: properties.Result === "timeout",
    startedAt: parseTime(properties.InactiveExitTimestamp),
    activeAt: parseTime(properties.ActiveEnterTimestamp),
    endedAt: parseTime(properties.ActiveExitTimestamp),
    offAt: parseTime(properties.InactiveEnterTimestamp),
    stopTimeoutMs: parseTimeout(properties.TimeoutStopUSec),
    controlGroup: properties.ControlGroup || null,
  };
}

function misunderstood(name: string, value: string | undefined): never {
  throw new Error(`No se entiende lo que contestó systemctl: ${name}=${value ?? "(falta)"}`);
}

function parseProperties(output: string): Properties {
  const found = new Map(output.split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  const required = PROPERTIES.map((name) => [name, found.get(name) ?? misunderstood(name, undefined)]);
  const optional = OPTIONAL.filter((name) => found.has(name)).map((name) => [name, found.get(name)]);
  return Object.fromEntries([...required, ...optional]) as Properties;
}

/** "@1798126765", en segundos. */
function parseTime(value: string): number | null {
  if (value === "") return null;
  return /^@\d+$/.test(value) ? Number(value.slice(1)) * 1000 : misunderstood("hora", value);
}

/** "1min 30s", o "infinity". */
function parseTimeout(value: string): number | null {
  if (value === "infinity") return null;
  let total = 0;
  for (const part of value.split(" ")) {
    const [, amount, unit = ""] = /^(\d+(?:\.\d+)?)([a-z]+)$/.exec(part) ?? [];
    total += Number(amount) * (UNITS[unit] ?? misunderstood("TimeoutStopUSec", value));
  }
  return total;
}
