import { readFile, stat } from "node:fs/promises";

/** Mucho más de lo que pesa cualquiera de los archivos que se miran. */
const MAX_BYTES = 4 * 1024 * 1024;

export interface WatchOptions {
  /** Para avisar que un archivo sigue sin poder usarse. No dice qué tiene adentro. */
  warn?: (message: string) => void;
  readText?: (path: string) => Promise<string>;
}

/**
 * Un archivo que escribe otro programa. Mirarlo seguido es barato: se lee solo cuando cambió.
 * Si está dañado, a medio escribir o es enorme, sigue valiendo lo último que se entendió, y se prueba de nuevo cuando cambie.
 */
export class WatchedFile<T> {
  readonly #path: string;
  readonly #parse: (text: string) => T;
  readonly #missing: T;
  readonly #warn: (message: string) => void;
  readonly #readText: (path: string) => Promise<string>;
  /** Lo que distingue lo último que se leyó: cambia con cada escritura, aunque el archivo pese lo mismo. */
  #version: string | null = null;
  #value: T | null = null;
  #writtenAt = 0;
  /** Por qué no sirve lo último que se leyó. */
  #problem: string | null = null;
  #timesFailed = 0;

  /** `parse` tiene que fallar si no entiende el texto. `missing` es lo que vale si el archivo no existe. */
  constructor(path: string, { parse, missing, warn = () => {}, readText = (path) => readFile(path, "utf8") }: { parse: (text: string) => T; missing: T } & WatchOptions) {
    this.#path = path;
    this.#parse = parse;
    this.#missing = missing;
    this.#warn = warn;
    this.#readText = readText;
  }

  /** Lo que dice el archivo, o null si nunca se pudo entender, y cuándo se escribió. */
  async look(): Promise<{ value: T | null; writtenAt: number }> {
    try {
      const info = await stat(this.#path, { bigint: true });
      this.#writtenAt = Math.round(Number(info.mtimeNs) / 1e6);
      // La versión se anota antes de leer: si cambia mientras se lee, la próxima vez se ve distinto y se lee de nuevo.
      const version = `${info.ino} ${info.size} ${info.ctimeNs}`;
      if (version !== this.#version) {
        this.#version = version;
        this.#problem = !info.isFile() ? "no es un archivo común" : info.size > MAX_BYTES ? "es demasiado grande" : null;
        if (!this.#problem) await this.#load();
      }
    } catch (error) {
      // No es por lo que dice el archivo: se prueba de nuevo aunque no cambie.
      this.#version = null;
      const { code } = error as NodeJS.ErrnoException;
      this.#problem = code === "ENOENT" ? null : `no se deja leer (${code})`;
      if (code === "ENOENT") this.#value = this.#missing;
    }
    if (!this.#problem) this.#timesFailed = 0;
    // Recién a la segunda: la primera puede ser que justo lo estaban escribiendo.
    else if (++this.#timesFailed === 2) this.#warn(`No se puede usar ${this.#path}: ${this.#problem}. Sigue valiendo lo último que se pudo leer.`);
    return { value: this.#value, writtenAt: this.#writtenAt };
  }

  async #load() {
    const text = await this.#readText(this.#path);
    try {
      this.#value = this.#parse(text);
    } catch {
      this.#problem = "está dañado o a medio escribir";
    }
  }
}
