import { connect, type Socket } from "node:net";
import type { RconSettings } from "./server-properties.ts";

const AUTH = 3;
const COMMAND = 2;
/** El largo de un paquete no puede pasar de esto: Minecraft parte las respuestas en pedazos de 4096. */
const MAX_PACKET = 4096 + 14;

/** Un problema con RCON. El mensaje nunca trae la clave. */
export class RconError extends Error {}

/**
 * Una sola conexión RCON que queda abierta: abrir una por consulta llena el registro de líneas.
 * Si algo sale mal se cierra, y la próxima consulta vuelve a conectar.
 * Solo sabe preguntar el TPS: los comandos van por la consola (ADR 0002).
 */
export class Rcon {
  /** Tiene la clave: no se muestra ni sale de acá. */
  readonly #settings: RconSettings;
  readonly #timeoutMs: number;
  #socket: Socket | null = null;
  #received = Buffer.alloc(0);
  #nextId = 1;
  /** El pedido que espera respuesta, y qué hacer cuando llega o cuando algo falla. */
  #waiting: { resolve: (reply: Reply) => void; reject: (error: RconError) => void } | null = null;

  constructor(settings: RconSettings, timeoutMs: number) {
    this.#settings = settings;
    this.#timeoutMs = timeoutMs;
  }

  /** Si se conecta igual que con estos datos, por ejemplo después de volver a leer la configuración. */
  sameAs(settings: RconSettings): boolean {
    const mine = this.#settings;
    return settings.host === mine.host && settings.port === mine.port && settings.password === mine.password;
  }

  /** Lo que contesta el comando `tps`. Uno a la vez. */
  async tps(): Promise<string> {
    if (!this.#socket) await this.#login();
    return (await this.#ask(COMMAND, "tps")).body;
  }

  close() {
    this.#fail(new RconError("Se cerró la conexión con RCON."));
  }

  async #login() {
    const socket = connect({ host: this.#settings.host, port: this.#settings.port });
    this.#socket = socket;
    // Los avisos de una conexión vieja no pueden cerrar la nueva.
    const ifCurrent = (handle: (...args: any[]) => void) => (...args: any[]) => void (this.#socket === socket && handle(...args));
    socket.on("data", ifCurrent((chunk: Buffer) => this.#read(chunk)));
    // Del error de Node solo se usa el código: su mensaje trae la dirección.
    socket.on("error", ifCurrent((error: NodeJS.ErrnoException) => this.#fail(new RconError(`No se puede hablar con RCON (${error.code ?? "error"}).`))));
    socket.on("close", ifCurrent(() => this.#fail(new RconError("RCON cortó la conexión."))));
    const id = this.#nextId;
    const reply = await this.#ask(AUTH, this.#settings.password);
    // Si la clave está mal, la respuesta llega con otro número de pedido.
    if (reply.id !== id) {
      const refused = new RconError("RCON rechazó la clave.");
      this.#fail(refused);
      throw refused;
    }
  }

  #ask(type: number, body: string): Promise<Reply> {
    const id = this.#nextId++;
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => this.#fail(new RconError("RCON no contestó a tiempo.")), this.#timeoutMs);
      this.#waiting = {
        resolve: (reply) => (clearTimeout(timer), resolve(reply)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      };
      this.#socket!.write(packet(id, type, body));
    });
  }

  /** Junta lo que llega hasta tener un paquete entero: una respuesta puede llegar partida. */
  #read(chunk: Buffer) {
    this.#received = Buffer.concat([this.#received, chunk]);
    while (this.#received.length >= 4) {
      const length = this.#received.readInt32LE(0);
      if (length < 10 || length > MAX_PACKET) return this.#fail(new RconError("RCON contestó algo que no se entiende."));
      if (this.#received.length < 4 + length) return;
      const reply = { id: this.#received.readInt32LE(4), body: this.#received.toString("utf8", 12, 4 + length - 2) };
      this.#received = this.#received.subarray(4 + length);
      const waiting = this.#waiting;
      this.#waiting = null;
      waiting?.resolve(reply);
    }
  }

  /** Cierra la conexión y le avisa al pedido que esperaba. */
  #fail(error: RconError) {
    const waiting = this.#waiting;
    this.#waiting = null;
    this.#socket?.destroy();
    this.#socket = null;
    this.#received = Buffer.alloc(0);
    waiting?.reject(error);
  }
}

interface Reply {
  id: number;
  body: string;
}

function packet(id: number, type: number, body: string): Buffer {
  const text = Buffer.from(body, "utf8");
  const bytes = Buffer.alloc(14 + text.length);
  bytes.writeInt32LE(10 + text.length, 0);
  bytes.writeInt32LE(id, 4);
  bytes.writeInt32LE(type, 8);
  text.copy(bytes, 12);
  return bytes;
}
