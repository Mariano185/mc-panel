import { stat } from "node:fs/promises";
import { openAny, type OpenFile } from "./open-file.ts";

/** Mucho más de lo que pesa cualquiera de los archivos que se miran. */
const MAX_BYTES = 4 * 1024 * 1024;
const TOO_BIG = "es demasiado grande";

/** Lo que dice un archivo, o null si pesa más que el tope: puede crecer después de haber mirado cuánto pesa. */
export async function readText(path: string, openFile: OpenFile = openAny): Promise<string | null> {
  const file = await openFile(path);
  // `end` es el último byte que se lee, contando desde cero: es uno más que el tope.
  const bytes = Buffer.concat(await file.createReadStream({ end: MAX_BYTES }).toArray());
  return bytes.length > MAX_BYTES ? null : bytes.toString("utf8");
}

export interface WatchOptions {
  /** Para avisar que un archivo sigue sin poder usarse. No dice qué tiene adentro. */
  warn?: (message: string) => void;
  readText?: (path: string) => Promise<string | null>;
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
  readonly #readText: (path: string) => Promise<string | null>;
  /** Lo que distingue lo último que se leyó: cambia con cada escritura, aunque el archivo pese lo mismo. */
  #version: string | null = null;
  #value: T | null = null;
  /** null si nunca se pudo ni mirar. */
  #writtenAt: number | null = null;
  /** Por qué no sirve lo último que se leyó. */
  #problem: string | null = null;
  #timesFailed = 0;

  /** `parse` tiene que fallar si no entiende el texto. `missing` es lo que vale si el archivo no existe. */
  constructor(path: string, { parse, missing, warn = () => {}, readText: read = readText }: { parse: (text: string) => T; missing: T } & WatchOptions) {
    this.#path = path;
    this.#parse = parse;
    this.#missing = missing;
    this.#warn = warn;
    this.#readText = read;
  }

  /** Lo último que se vio: qué dice el archivo, o null si nunca se pudo entender, y cuándo se escribió. */
  get last(): { value: T | null; writtenAt: number | null } {
    return { value: this.#value, writtenAt: this.#writtenAt };
  }

  /** Mira el archivo, y si cambió lo lee. */
  async look() {
    try {
      const info = await stat(this.#path, { bigint: true });
      this.#writtenAt = Math.round(Number(info.mtimeNs) / 1e6);
      // La versión se anota antes de leer: si cambia mientras se lee, la próxima vez se ve distinto y se lee de nuevo.
      const version = `${info.ino} ${info.size} ${info.ctimeNs}`;
      if (version !== this.#version) {
        this.#version = version;
        this.#problem = !info.isFile() ? "no es un archivo común" : info.size > MAX_BYTES ? TOO_BIG : null;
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
    return this.last;
  }

  async #load() {
    const text = await this.#readText(this.#path);
    if (text === null) return void (this.#problem = TOO_BIG);
    try {
      this.#value = this.#parse(text);
    } catch {
      this.#problem = "está dañado o a medio escribir";
    }
  }
}
