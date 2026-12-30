import { request } from "node:http";
import type { Duplex } from "node:stream";

/** La versión de la API que se usa: la de Docker 25, que las siguientes todavía entienden. */
const API = "/v1.44";
export const TIMEOUT_MS = 5000;

/** Docker no contestó: puede estar apagado, reiniciándose o colgado. */
export class DockerDown extends Error {}

export interface DockerReply {
  status: number;
  text: string;
}

/** Le habla a Docker por su socket local. Es lo único del agente que lo hace. */
export class Docker {
  readonly #socketPath: string;
  readonly #timeoutMs: number;

  constructor(socketPath: string, timeoutMs = TIMEOUT_MS) {
    this.#socketPath = socketPath;
    this.#timeoutMs = timeoutMs;
  }

  /**
   * Se conecta con la entrada de un contenedor. Lo que se escribe llega tal cual, sin pasar por ninguna shell. Cuando se
   * termina de escribir, Docker se lo pasa entero al server y recién ahí cierra la conexión. null si el contenedor no existe,
   * o si está pausado o volviendo a prenderse.
   */
  attach(container: string, signal: AbortSignal): Promise<Duplex | null> {
    return new Promise((resolve, reject) => {
      const headers = { Connection: "Upgrade", Upgrade: "tcp" };
      const sent = request({ socketPath: this.#socketPath, method: "POST", path: `${API}/containers/${container}/attach?stream=1&stdin=1`, signal, agent: false, headers });
      sent.on("upgrade", (_, socket) => resolve(socket));
      sent.on("response", (response) => {
        response.destroy();
        if (response.statusCode === 404 || response.statusCode === 409) resolve(null);
        else reject(new Error(`Docker contestó ${response.statusCode} en vez de abrir la entrada del server.`));
      });
      sent.on("error", (error) => reject(down(signal.aborted ? "Tarda demasiado." : error.message)));
      sent.end();
    });
  }

  /** `path` ya viene armado: quien llama se ocupa de escapar lo que haga falta. */
  ask(method: "GET" | "POST", path: string, { body, signal = AbortSignal.timeout(this.#timeoutMs) }: { body?: object; signal?: AbortSignal } = {}): Promise<DockerReply> {
    return new Promise((resolve, reject) => {
      const sent = request({ socketPath: this.#socketPath, method, path: API + path, signal, agent: false, headers: { "content-type": "application/json" } }, (response) => {
        let text = "";
        response.setEncoding("utf8").on("data", (chunk: string) => (text += chunk));
        response.on("end", () => resolve({ status: response.statusCode!, text }));
        response.on("error", (error) => reject(down(error.message)));
      });
      sent.on("error", (error) => reject(down(signal.aborted ? "Tarda demasiado." : error.message)));
      sent.end(body && JSON.stringify(body));
    });
  }

  /** Lo que contesta, ya leído. null si lo que se busca no existe. */
  async get(path: string, signal?: AbortSignal): Promise<unknown> {
    const { status, text } = await this.ask("GET", path, { signal });
    if (status === 404) return null;
    if (status !== 200) throw unexpected(status, text);
    return parse(text);
  }

  /** Le pide un cambio. Si no se dice cuánto esperar, espera lo que haga falta. false si le falta algo para hacerlo, como el contenedor. */
  async post(path: string, { body, signal = new AbortController().signal }: { body?: object; signal?: AbortSignal } = {}): Promise<boolean> {
    const { status, text } = await this.ask("POST", path, { body, signal });
    if (status === 404) return false;
    // 304: ya estaba así.
    if (status !== 304 && (status < 200 || status > 299)) throw unexpected(status, text);
    return true;
  }

  /** Baja una imagen. */
  async pull(image: string): Promise<void> {
    const { status, text } = await this.ask("POST", `/images/create?fromImage=${encodeURIComponent(image)}`, { signal: new AbortController().signal });
    // Si se corta a mitad de camino ya contestó que iba bien: lo dice en el último renglón.
    if (status !== 200 || /"error"/.test(text.trim().split("\n").at(-1)!)) throw unexpected(status, text.trim().split("\n").at(-1)!);
  }

  /** Lo que ya pasó con un contenedor, de a una cosa por línea. Docker solo se acuerda de lo último. */
  async events(container: string, event: string, since: number): Promise<unknown[]> {
    const filters = JSON.stringify({ type: ["container"], container: [container], event: [event] });
    const query = new URLSearchParams({ since: String(since / 1000), until: String(Date.now() / 1000), filters });
    const { status, text } = await this.ask("GET", `/events?${query}`);
    if (status !== 200) throw unexpected(status, text);
    return text.split("\n").filter(Boolean).map(parse);
  }
}

const down = (reason: string) => new DockerDown(`Docker no contesta. ${reason}`);

const unexpected = (status: number, text: string) => new Error(`Docker contestó ${status}: ${text.trim()}`);

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`No se entiende lo que contestó Docker: ${text.slice(0, 200) || "(nada)"}`);
  }
}
