import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** Lo que gastó el servicio según el sistema: la memoria de ahora y el procesador acumulado. */
export interface Usage {
  /** Sin los archivos que el sistema guarda en caché, que inflan el número. */
  memoryBytes: number;
  /** El procesador usado desde que arrancó el servicio, en microsegundos. */
  cpuUsec: number;
}

/** Lee el grupo de control del servicio (cgroup v2), donde están todos sus procesos. Solo lee. */
export async function readUsage(dir: string): Promise<Usage> {
  const [current, memory, cpu] = await Promise.all(["memory.current", "memory.stat", "cpu.stat"].map((name) => readFile(join(dir, name), "utf8")));
  const memoryBytes = Number(current!.trim()) - field(memory!, "file");
  const cpuUsec = field(cpu!, "usage_usec");
  if (!Number.isFinite(memoryBytes) || memoryBytes < 0) throw new Error(`No se entiende la memoria de ${dir}.`);
  return { memoryBytes, cpuUsec };
}

function field(text: string, name: string): number {
  const found = new RegExp(`^${name} (\\d+)$`, "m").exec(text);
  if (!found) throw new Error(`Falta ${name} en las lecturas del sistema.`);
  return Number(found[1]);
}
