import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Service } from "./service.ts";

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
export async function showService(service: string): Promise<Service> {
  const { stdout } = await run("systemctl", ["show", "--timestamp=unix", `--property=${[...PROPERTIES, ...OPTIONAL].join(",")}`, "--", service], { timeout: 5000 });
  return parseService(stdout);
}

/** Ante algo que no se entiende falla: es preferible no saber a mostrar un estado inventado. */
export function parseService(output: string): Service {
  const properties = parseProperties(output);
  if (properties.LoadState === "not-found") throw new Error("El servicio no existe.");
  const state = STATES[properties.ActiveState] ?? misunderstood("ActiveState", properties.ActiveState);
  const stopTimeout = parseTimeout(properties.TimeoutStopUSec);
  return {
    state: state === "failed" && properties.ExecMainStatus === CLOSED_WHEN_ASKED ? "inactive" : state,
    requested: properties.Job !== "",
    // La primera vez, mientras espera para volver a prenderlo todavía no la contó.
    restarts: Math.max(Number(properties.NRestarts), properties.SubState.startsWith("auto-restart") ? 1 : 0),
    timedOut: properties.Result === "timeout",
    startedAt: parseTime(properties.InactiveExitTimestamp),
    activeAt: parseTime(properties.ActiveEnterTimestamp),
    endedAt: parseTime(properties.ActiveExitTimestamp),
    offAt: parseTime(properties.InactiveEnterTimestamp),
    // Lo que espera cuenta dos veces: para el programa que lo apaga y, si no alcanza, para el proceso.
    stopLimitMs: stopTimeout === null ? null : 2 * stopTimeout,
    // Dónde están sus procesos en el árbol de grupos de control (cgroup).
    usageOf: properties.ControlGroup || null,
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

/** "1min 30s", o "infinity". En milisegundos, o null si no hay límite. */
export function parseTimeout(value: string): number | null {
  if (value === "infinity") return null;
  let total = 0;
  for (const part of value.split(" ")) {
    const [, amount, unit = ""] = /^(\d+(?:\.\d+)?)([a-z]+)$/.exec(part) ?? [];
    total += Number(amount) * (UNITS[unit] ?? misunderstood("TimeoutStopUSec", value));
  }
  return total;
}
