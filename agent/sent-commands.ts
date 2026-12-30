import type { CheatNote } from "./cheat-notes.ts";

/** Lo más que puede tardar el plugin en anotar un comando, con el server muy trabado. */
const NOTED_WITHIN_MS = 60_000;
/** Los que se recuerdan. La mayoría no son trampas, y el plugin no los anota nunca. */
const KEEP = 1000;

interface Sent {
  by: string;
  text: string;
  at: number;
}

/**
 * De qué cuenta es cada comando que se mandó desde el panel. El plugin no sabe de cuentas, así que se lo reconoce por el texto
 * y la hora. Si dos mandaron lo mismo, el server los hace en el orden en que le llegaron.
 */
export class SentCommands {
  #sent: Sent[] = [];
  /** Las cuentas ya reconocidas, por el número que le puso el plugin al comando. */
  readonly #known = new Map<string, string>();

  /** Hay que llamarlo antes de mandarlo: el plugin puede anotarlo enseguida. Devuelve cómo olvidarlo, si no llegó. */
  add(command: string, by: string, at: number): () => void {
    const sent = { by, text: comparable(command), at };
    this.#sent = [...this.#sent, sent].slice(-KEEP);
    return () => (this.#sent = this.#sent.filter((other) => other !== sent));
  }

  /** La cuenta que mandó lo que anotó el plugin, o undefined si no salió del panel. */
  accountOf({ order, at, cheat }: CheatNote): string | undefined {
    if (!order || !cheat || !("typed" in cheat) || !cheat.typed) return undefined;
    // Un comando puede dejar varias anotaciones: una por cada jugador al que le tocó.
    const known = this.#known.get(order);
    if (known) return known;
    const text = comparable(cheat.typed);
    const found = this.#sent.find((sent) => sent.text === text && sent.at <= at && at - sent.at <= NOTED_WITHIN_MS);
    if (!found) return undefined;
    this.#sent = this.#sent.filter((sent) => sent !== found);
    this.#known.set(order, found.by);
    if (this.#known.size > KEEP) this.#known.delete(this.#known.keys().next().value!);
    return found.by;
  }
}

/** Como lo anota el plugin: sin la barra ni las puntas en blanco, y sin lo que no se ve. */
const comparable = (command: string) => command.replace(/\p{C}/gu, "").trim().replace(/^\//, "");
