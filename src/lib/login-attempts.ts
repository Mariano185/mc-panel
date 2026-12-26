import { isAccountName } from "./account-rules.ts";

export const MAX_FAILURES = 5;
const MAX_ACCOUNT_FAILURES = 20;
export const BLOCK_MINUTES = 15;

/** Cuenta los fallos de cada quién. Vive en memoria: reiniciar el panel los borra. */
class Failures {
  readonly #max: number;
  readonly #failures = new Map<string, { count: number; forgetAt: number }>();

  constructor(max: number) {
    this.#max = max;
  }

  blockedFor(who: string, now: number): number {
    const failures = this.#failures.get(who);
    return failures && failures.count >= this.#max ? Math.max(0, failures.forgetAt - now) : 0;
  }

  add(who: string, now: number) {
    for (const [other, { forgetAt }] of this.#failures) if (forgetAt <= now) this.#failures.delete(other);
    this.#failures.set(who, { count: (this.#failures.get(who)?.count ?? 0) + 1, forgetAt: now + BLOCK_MINUTES * 60_000 });
  }

  forget(who: string) {
    this.#failures.delete(who);
  }
}

/**
 * Los intentos fallidos de cada IP, y los de cada cuenta vengan de donde vengan.
 * También se cuentan los de un nombre que no existe: si no, el bloqueo diría quién tiene cuenta.
 */
export class LoginAttempts {
  readonly #addresses = new Failures(MAX_FAILURES);
  readonly #accounts = new Failures(MAX_ACCOUNT_FAILURES);

  /** Cuánto falta para que esta IP pueda probar de nuevo, en milisegundos. 0 si ya puede. */
  blockedFor(ip: string, now: number): number {
    return this.#addresses.blockedFor(ip, now);
  }

  /**
   * Anota el intento como fallido antes de revisar la contraseña, así muchos pedidos
   * a la vez no esquivan el límite. Devuelve cuánto falta para poder probar, o 0 si ya se puede.
   */
  count(ip: string, name: string, now: number): number {
    const account = name.toLowerCase();
    const blocked = Math.max(this.#addresses.blockedFor(ip, now), this.#accounts.blockedFor(account, now));
    if (blocked === 0) {
      this.#addresses.add(ip, now);
      // Lo que no puede ser el nombre de una cuenta no hace falta recordarlo.
      if (isAccountName(name)) this.#accounts.add(account, now);
    }
    return blocked;
  }

  succeed(ip: string, name: string) {
    this.#addresses.forget(ip);
    this.#accounts.forget(name.toLowerCase());
  }
}

/** Los de este proceso. */
export const loginAttempts = new LoginAttempts();
