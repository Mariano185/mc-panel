/** Cuántas cosas a la vez puede tener en curso cada cuenta. */
export class Quota {
  readonly #max: number;
  readonly #used = new Map<number, number>();

  constructor(max: number) {
    this.#max = max;
  }

  isFull = (accountId: number) => (this.#used.get(accountId) ?? 0) >= this.#max;

  /** Ocupa un lugar y devuelve la función para dejarlo, que se puede llamar más de una vez. Si no queda ninguno, null. */
  take(accountId: number): (() => void) | null {
    if (this.isFull(accountId)) return null;
    this.#used.set(accountId, (this.#used.get(accountId) ?? 0) + 1);
    let taken = true;
    return () => {
      if (!taken) return;
      taken = false;
      const left = this.#used.get(accountId)! - 1;
      if (left > 0) this.#used.set(accountId, left);
      else this.#used.delete(accountId);
    };
  }
}

export const TOO_MANY = "Estás pidiendo muchas cosas a la vez. Esperá un momento y probá de nuevo.";
