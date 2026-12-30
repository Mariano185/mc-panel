import { readFileSync, rmSync, writeFileSync } from "node:fs";

/** Un apagado que se pidió y Docker todavía no recibió. */
export interface ShutdownOrder {
  restart: boolean;
  /** Desde cuándo estaba prendido el server cuando se pidió. */
  run: number;
  /** Cuándo se pidió. */
  at: number;
}

/** Lo guarda en el disco, para que un reinicio del agente mientras espera a los que juegan no lo pierda. */
export class ShutdownOrderFile {
  readonly #path: string;
  readonly #warn: (message: string) => void;

  constructor(path: string, warn: (message: string) => void = console.error) {
    this.#path = path;
    this.#warn = warn;
  }

  load(): ShutdownOrder | null {
    try {
      const { restart, run, at } = JSON.parse(readFileSync(this.#path, "utf8")) as Partial<ShutdownOrder>;
      if (typeof restart === "boolean" && typeof run === "number" && typeof at === "number") return { restart, run, at };
      throw new Error("está dañado");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.#warn(`No se pudo leer si había un apagado pendiente. ${(error as Error).message}`);
      return null;
    }
  }

  save(order: ShutdownOrder | null) {
    try {
      if (order) writeFileSync(this.#path, JSON.stringify(order));
      else rmSync(this.#path, { force: true });
    } catch (error) {
      this.#warn(`No se pudo guardar el apagado pendiente: si el agente se reinicia ahora, se pierde. ${(error as Error).message}`);
    }
  }
}
