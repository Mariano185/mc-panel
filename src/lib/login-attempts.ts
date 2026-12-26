export const MAX_FAILURES = 5;
const MAX_ACCOUNT_FAILURES = 20;
export const BLOCK_MINUTES = 15;
const WINDOW_MS = BLOCK_MINUTES * 60_000;

interface Failure {
  ip: string;
  /** El nombre que se escribió, exista o no: si no se contaran los que no existen, el bloqueo diría quién tiene cuenta. */
  name: string;
  /** Si vino de un navegador donde ya se había entrado con esa cuenta. */
  known: boolean;
  at: number;
}

/**
 * Los intentos fallidos de los últimos 15 minutos. Hay un límite para cada IP y otro para cada cuenta, vengan de donde vengan.
 * Los navegadores donde ya se entró tienen el suyo: si no, cualquiera dejaría sin entrar al dueño probando con su nombre.
 * Vive en memoria: reiniciar el panel lo borra.
 */
export class LoginAttempts {
  /** Del más viejo al más nuevo. */
  #failures: Failure[] = [];

  /** Cuánto falta para que esta IP pueda probar de nuevo, en milisegundos. 0 si ya puede. */
  blockedFor(ip: string, now: number): number {
    return this.#wait((failure) => failure.ip === ip, MAX_FAILURES, now);
  }

  /**
   * Anota el intento como fallido antes de revisar la contraseña, así muchos pedidos
   * a la vez no esquivan el límite. Devuelve cuánto falta para poder probar, o 0 si ya se puede.
   */
  count(ip: string, name: string, now: number, known = false): number {
    const key = accountKey(name);
    const blocked = Math.max(this.blockedFor(ip, now), this.#wait((failure) => failure.name === key && failure.known === known, MAX_ACCOUNT_FAILURES, now));
    if (blocked === 0) this.#failures = [...this.#failures.filter(({ at }) => at > now - WINDOW_MS), { ip, name: key, known, at: now }];
    return blocked;
  }

  /** Olvida los fallos con esa cuenta. Los que esa IP tuvo con otras siguen contando, y los de afuera también si se entró desde un navegador conocido. */
  succeed(name: string, known = false) {
    this.#failures = this.#failures.filter((failure) => failure.name !== accountKey(name) || (known && !failure.known));
  }

  /** Cuánto falta para que queden menos de `max`. */
  #wait(matches: (failure: Failure) => boolean, max: number, now: number): number {
    const oldest = this.#failures.filter((failure) => matches(failure) && failure.at > now - WINDOW_MS).at(-max);
    return oldest ? oldest.at + WINDOW_MS - now : 0;
  }
}

/** Le contesta a quien tiene que esperar, y devuelve qué decirle en la pantalla. */
export function refuse(response: { status?: number; headers: Headers }, blockedMs: number): string {
  response.status = 429;
  response.headers.set("Retry-After", String(Math.ceil(blockedMs / 1000)));
  const minutes = Math.ceil(blockedMs / 60_000);
  return `Demasiados intentos. Probá de nuevo en ${minutes === 1 ? "1 minuto" : `${minutes} minutos`}.`;
}

/** Mayúsculas y minúsculas son lo mismo. Se corta porque es texto de cualquiera, y ningún nombre es tan largo. */
const accountKey = (name: string) => name.slice(0, 20).toLowerCase();

/** Los de este proceso. */
export const loginAttempts = new LoginAttempts();
