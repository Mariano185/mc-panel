export const MAX_FAILURES = 5;
export const BLOCK_MINUTES = 15;

/**
 * Cuenta los intentos fallidos de cada IP. Es por IP y no general para que otro equipo de la red
 * no pueda dejar afuera al dueño. Vive en memoria: reiniciar el panel lo borra.
 */
export class LoginAttempts {
  readonly #failures = new Map<string, { count: number; forgetAt: number }>();

  /** Cuánto falta para que esta IP pueda probar de nuevo, en milisegundos. 0 si ya puede. */
  blockedFor(ip: string, now: number): number {
    const failures = this.#failures.get(ip);
    return failures && failures.count >= MAX_FAILURES ? Math.max(0, failures.forgetAt - now) : 0;
  }

  /**
   * Anota el intento como fallido antes de revisar la contraseña, así muchos pedidos
   * a la vez no esquivan el límite. Devuelve lo mismo que `blockedFor`.
   */
  count(ip: string, now: number): number {
    for (const [other, { forgetAt }] of this.#failures) if (forgetAt <= now) this.#failures.delete(other);
    const blocked = this.blockedFor(ip, now);
    if (blocked === 0) {
      const previous = this.#failures.get(ip)?.count ?? 0;
      this.#failures.set(ip, { count: previous + 1, forgetAt: now + BLOCK_MINUTES * 60_000 });
    }
    return blocked;
  }

  succeed(ip: string) {
    this.#failures.delete(ip);
  }
}

/** Los de este proceso. */
export const loginAttempts = new LoginAttempts();
