import { ActionError } from "./action-error.ts";

/** Los cambios que puede pedir una cuenta de corrido. Es mucho más de lo que hace alguien a mano. */
const BURST = 60;
/** Cada cuánto recupera uno. */
const RECOVER_MS = 1000;

/**
 * Cuántos cambios seguidos pide cada cuenta. Sin un tope, una sola podría tapar la consola, llenar la bitácora o mandar tantos
 * comandos que ya no se supiera de quién fue una trampa.
 */
export class Pace {
  /** Los que ya gastó cada una, y cuándo se hizo la cuenta. */
  readonly #spent = new Map<string, { count: number; at: number }>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Anota un cambio, o falla si esa cuenta ya pidió demasiados. */
  spend(account: string) {
    const now = this.#now();
    const { count, at } = this.#spent.get(account) ?? { count: 0, at: now };
    // Si la hora de la máquina se corrigió para atrás, se cuenta desde ahora.
    const left = Math.max(0, count - Math.max(0, now - at) / RECOVER_MS);
    if (now < at) this.#spent.set(account, { count: left, at: now });
    if (left > BURST - 1) throw new ActionError("invalid_state", "Estás pidiendo demasiadas cosas seguidas. Esperá un minuto y probá de nuevo.");
    this.#spent.set(account, { count: left + 1, at: now });
  }
}
