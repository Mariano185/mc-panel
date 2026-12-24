import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const FORMAT = /^scrypt:([\w-]{22}):([\w-]{43})$/;

/** El hash de `demo`. Con este valor, la pantalla de login dice cuál es la contraseña. */
export const DEMO_PASSWORD_HASH = "scrypt:WJBv-1WM84tk731QEFCFbQ:vHdYUqzPPQSwRIL5TiCuzpKjRjVX6_pvgYiLlVG-xyQ";

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Una misma letra con tilde se puede escribir de dos formas: según el teclado cambia el texto.
    scrypt(password.normalize("NFKC"), salt, KEY_BYTES, COST, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/** Lo que se guarda en el `.env`: nunca la contraseña. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt);
  return `scrypt:${salt.toString("base64url")}:${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const [, salt, key] = FORMAT.exec(hash) ?? [];
  if (!salt || !key) return false;
  return timingSafeEqual(await derive(password, Buffer.from(salt, "base64url")), Buffer.from(key, "base64url"));
}

/** El hash configurado. Falla si no hay uno válido: sin contraseña, el panel no puede atender a nadie. */
export function configuredPasswordHash(): string {
  const hash = process.env.PANEL_PASSWORD_HASH ?? "";
  if (FORMAT.test(hash)) return hash;
  const problem = hash ? "PANEL_PASSWORD_HASH no tiene el formato esperado." : "Falta la contraseña del panel.";
  throw new Error(`${problem}\nCreala con "npm run password" y copiá la línea que devuelve en el archivo .env.`);
}
