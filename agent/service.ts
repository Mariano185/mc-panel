/** Lo que sabe del server quien lo prende, sea systemd o Docker. Las horas van en milisegundos, o null si no las tiene. */
export interface Service {
  state: "active" | "activating" | "deactivating" | "inactive" | "failed";
  /** Si lo que está haciendo se lo pidió alguien. Cuando el proceso termina solo, nadie lo pidió. */
  requested: boolean;
  /** Cuántas veces se cortó solo, y el sistema lo volvió a prender o está por hacerlo. Vuelve a cero al prenderlo o reiniciarlo a mano. */
  restarts: number;
  /** Si la última vez no terminó a tiempo y el sistema lo cortó a la fuerza. */
  timedOut: boolean;
  startedAt: number | null;
  activeAt: number | null;
  endedAt: number | null;
  offAt: number | null;
  /** Lo que puede tardar en apagarse antes de que sea un problema, o null si no tiene límite. */
  stopLimitMs: number | null;
  /** De dónde sacar lo que gastan sus procesos, o null si no está corriendo. */
  usageOf: string | null;
}
