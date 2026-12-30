import { type FileHandle, stat } from "node:fs/promises";
import { openAny, type OpenFile } from "./open-file.ts";

/** Lo nuevo del registro: las líneas completas, y cuándo se escribió el archivo por última vez. */
export interface LogRead {
  lines: string[];
  writtenAt: number;
}

const NEWLINE = 0x0a;
/** Al arrancar se lee el registro entero, salvo que sea enorme: alcanza con lo último. */
const START_BYTES = 32 * 1024 * 1024;

/** Sigue un archivo de registro a medida que crece. Solo lo lee. */
export class LogFile {
  readonly #path: string;
  #file: FileHandle | null = null;
  #position = 0;
  /** Lo que llegó después del último salto de línea: una línea a medio escribir. */
  #partial = Buffer.alloc(0);
  #skipFirst = false;

  readonly #startBytes: number;
  readonly #openFile: OpenFile;

  constructor(path: string, { startBytes = START_BYTES, openFile = openAny }: { startBytes?: number; openFile?: OpenFile } = {}) {
    this.#path = path;
    this.#openFile = openFile;
    this.#startBytes = startBytes;
  }

  /**
   * Las líneas completas que se escribieron desde la última vez. Si el archivo todavía no existe, ninguna.
   * Cuando el server arranca, guarda el registro con otro nombre y empieza uno nuevo: se termina de leer
   * el viejo, que sigue abierto, y se sigue con el nuevo desde el principio.
   */
  async read(): Promise<LogRead> {
    if (!this.#file) {
      this.#file = await this.#open();
      if (!this.#file) return { lines: [], writtenAt: Date.now() };
      // Si hay que saltear el principio, la primera línea que queda está cortada: se descarta.
      const { size } = await this.#file.stat();
      if (size > this.#startBytes) {
        this.#position = size - this.#startBytes;
        this.#skipFirst = true;
      }
    }
    const lines = await this.#readNew(this.#file);
    if (await this.#replaced(this.#file)) {
      lines.push(...(await this.#readNew(this.#file)));
      // Lo que quedó sin salto de línea ya no se va a completar.
      if (this.#partial.length > 0) lines.push(this.#partial.toString("utf8"));
      await this.#file.close();
      this.#file = await this.#open();
      this.#position = 0;
      this.#partial = Buffer.alloc(0);
      if (this.#file) lines.push(...(await this.#readNew(this.#file)));
    }
    const { mtimeMs } = this.#file ? await this.#file.stat() : { mtimeMs: Date.now() };
    return { lines, writtenAt: mtimeMs };
  }

  async #open(): Promise<FileHandle | null> {
    try {
      return await this.#openFile(this.#path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  /** Si en el lugar del archivo que está abierto ahora hay otro. Si no hay ninguno, todavía no se creó el nuevo. */
  async #replaced(file: FileHandle): Promise<boolean> {
    const now = await stat(this.#path).catch(() => null);
    return now !== null && now.ino !== (await file.stat()).ino;
  }

  async #readNew(file: FileHandle): Promise<string[]> {
    const { size } = await file.stat();
    // Si alguien lo vació, se empieza de nuevo.
    if (size < this.#position) [this.#position, this.#partial] = [0, Buffer.alloc(0)];
    if (size <= this.#position) return [];
    const bytes = Buffer.alloc(size - this.#position);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, this.#position);
    this.#position += bytesRead;
    const text = Buffer.concat([this.#partial, bytes.subarray(0, bytesRead)]);
    const end = text.lastIndexOf(NEWLINE);
    this.#partial = text.subarray(end + 1);
    if (end === -1) return [];
    const lines = text.toString("utf8", 0, end).split("\n");
    if (this.#skipFirst) {
      this.#skipFirst = false;
      lines.shift();
    }
    return lines;
  }
}
