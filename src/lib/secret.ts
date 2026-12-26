import { createHash, randomBytes } from "node:crypto";

/** Un valor al azar imposible de adivinar, para un enlace o una sesión. */
export const newSecret = () => randomBytes(32).toString("base64url");

/** Lo que se guarda de ese valor. Alcanza con un hash rápido: no es una contraseña, y no se puede ir probando. */
export const secretHash = (secret: string) => createHash("sha256").update(secret).digest("base64url");
