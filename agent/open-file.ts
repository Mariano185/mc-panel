import { constants } from "node:fs";
import { type FileHandle, open, readlink, realpath } from "node:fs/promises";
import { sep } from "node:path";

/** Cómo se abre, para leer, un archivo del server. */
export type OpenFile = (path: string) => Promise<FileHandle>;

/** Abre cualquiera, siguiendo los enlaces: el mundo puede estar en otro disco. */
export const openAny: OpenFile = (path) => open(path, "r");

/**
 * Abre solo archivos comunes que estén adentro de la carpeta. A un server en un contenedor lo que hay afuera no le importa,
 * porque no lo ve: un enlace que lleve ahí solo serviría para que el agente lea por él algo de esta máquina, y lo muestre.
 */
export const openInside = (dir: string): OpenFile => async (path) => {
  // Sin esperar: abrir una tubería se quedaría colgado hasta que alguien escriba.
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    // Se mira lo que quedó abierto, y no la ruta: el enlace puede cambiar en el medio.
    const [real, root, info] = await Promise.all([readlink(`/proc/self/fd/${file.fd}`), realpath(dir), file.stat()]);
    if (!real.startsWith(root + sep)) throw new Refused(`${path} está afuera de la carpeta del server`);
    if (!info.isFile()) throw new Refused(`${path} no es un archivo común`);
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
};

class Refused extends Error {
  /** Para quien solo mira el código, es como no tener permiso. */
  readonly code = "EACCES";
}
