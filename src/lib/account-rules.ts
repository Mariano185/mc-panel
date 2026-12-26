/** Lo que se le pide a una cuenta. Lo usan el panel y el navegador, que lo va diciendo mientras se escribe. */
export const NAME_HELP = "De 3 a 16 letras (sin tildes ni ñ), números o guiones bajos.";
export const PASSWORD_MIN = 12;

export const isAccountName = (name: string) => /^[A-Za-z0-9_]{3,16}$/.test(name);

/** Qué le falta a una contraseña nueva, o null si alcanza. */
export function passwordProblem(password: string): string | null {
  const missing = PASSWORD_MIN - [...password].length;
  if (missing <= 0) return null;
  return `${missing === 1 ? "Falta 1 letra" : `Faltan ${missing} letras`} para llegar a ${PASSWORD_MIN}.`;
}
