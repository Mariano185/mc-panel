import { type FileHandle, readdir } from "node:fs/promises";
import { join } from "node:path";
import { type CheatNote, parseCheatNote } from "./cheat-notes.ts";
import { openAny, type OpenFile } from "./open-file.ts";

/** El plugin escribe uno por mes. Los nombres, en orden, van del más viejo al más nuevo. */
const FILE_NAME = /^cheats-\d{4}-\d{2}\.jsonl$/;
/** Lo que se lee por vez, que es también lo más larga que puede ser una línea. */
const CHUNK_BYTES = 256 * 1024;
const NEWLINE = 0x0a;

/** Por dónde va la lectura de un archivo. */
interface Progress {
  inode: number;
  /** Dónde empieza la primera línea que falta leer. */
  position: number;
  /** Si está en el medio de una línea enorme, que se saltea. */
  skipping: boolean;
}

/** Lo que anota el plugin, a medida que crece. Solo lo lee. Al arrancar lo lee entero: quien guarda se fija qué ya tenía. */
export class CheatFiles {
  readonly #dir: string;
  readonly #warn: (message: string) => void;
  readonly #openFile: OpenFile;
  readonly #progress = new Map<string, Progress>();

  constructor(dir: string, { warn = () => {}, openFile = openAny }: { warn?: (message: string) => void; openFile?: OpenFile } = {}) {
    this.#dir = dir;
    this.#openFile = openFile;
    this.#warn = warn;
  }

  /** Pasa lo nuevo a `save`, de a tandas y en orden. Si `save` falla, la próxima vez se lo vuelve a pasar. */
  async read(save: (notes: CheatNote[]) => void) {
    const names = (await this.#names()).filter((name) => FILE_NAME.test(name)).sort();
    // Si después aparece otro con el mismo nombre se lee entero, aunque el sistema le dé el mismo inodo.
    for (const name of this.#progress.keys()) if (!names.includes(name)) this.#progress.delete(name);
    for (const name of names) {
      const file = await this.#openFile(join(this.#dir, name));
      try {
        await this.#readNew(name, file, save);
      } finally {
        await file.close();
      }
    }
  }

  async #names(): Promise<string[]> {
    try {
      return await readdir(this.#dir);
    } catch (error) {
      // Si el plugin nunca anotó nada, la carpeta no existe.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  async #readNew(name: string, file: FileHandle, save: (notes: CheatNote[]) => void) {
    const { ino: inode, size } = await file.stat();
    const last = this.#progress.get(name);
    // Si es otro archivo, o si alguien lo vació, se empieza de nuevo.
    let progress: Progress = last && last.inode === inode && last.position <= size ? last : { inode, position: 0, skipping: false };
    let damaged = 0;
    while (progress.position < size) {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(CHUNK_BYTES), 0, CHUNK_BYTES, progress.position);
      const bytes = buffer.subarray(0, bytesRead);
      const end = bytes.lastIndexOf(NEWLINE) + 1;
      // La última línea puede estar a medio escribir: se la espera, salvo que ya sea enorme.
      if (end === 0 && bytesRead < CHUNK_BYTES) break;
      const lines = end === 0 ? [] : bytes.toString("utf8", 0, end - 1).split("\n");
      if (progress.skipping && end > 0) lines.shift();
      const notes = lines.filter((line) => line !== "").map(parseCheatNote);
      save(notes.filter((note) => note !== null));
      damaged += notes.filter((note) => note === null).length + (end === 0 && !progress.skipping ? 1 : 0);
      progress = { inode, position: progress.position + (end || bytesRead), skipping: end === 0 };
      this.#progress.set(name, progress);
    }
    if (damaged > 0) this.#warn(`En ${name} hay ${damaged === 1 ? "1 línea que no se entiende" : `${damaged} líneas que no se entienden`}: se saltea${damaged === 1 ? "" : "n"}.`);
  }
}
