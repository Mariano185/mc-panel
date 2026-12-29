import { request } from "node:http";

/** La versión de la API que se usa: la de Docker 25, que las siguientes todavía entienden. */
const API = "/v1.44";
const TIMEOUT_MS = 5000;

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

  /** `path` ya viene armado: quien llama se ocupa de escapar lo que haga falta. */
  ask(method: "GET" | "POST", path: string, body?: object): Promise<DockerReply> {
    return new Promise((resolve, reject) => {
      const down = (reason: string) => reject(new DockerDown(`Docker no contesta. ${reason}`));
      const signal = AbortSignal.timeout(this.#timeoutMs);
      const sent = request({ socketPath: this.#socketPath, method, path: API + path, signal, agent: false, headers: { "content-type": "application/json" } }, (response) => {
        let text = "";
        response.setEncoding("utf8").on("data", (chunk: string) => (text += chunk));
        response.on("end", () => resolve({ status: response.statusCode!, text }));
        response.on("error", (error) => down(error.message));
      });
      sent.on("error", (error) => down(signal.aborted ? "Tarda demasiado." : error.message));
      sent.end(body && JSON.stringify(body));
    });
  }

  /** Lo que contesta, ya leído. null si lo que se busca no existe. */
  async get(path: string): Promise<unknown> {
    const { status, text } = await this.ask("GET", path);
    if (status === 404) return null;
    if (status !== 200) throw unexpected(status, text);
    return parse(text);
  }

  /** Le pide un cambio. */
  async post(path: string, body?: object): Promise<void> {
    const { status, text } = await this.ask("POST", path, body);
    if (status < 200 || status > 299) throw unexpected(status, text);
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

const unexpected = (status: number, text: string) => new Error(`Docker contestó ${status}: ${text.trim()}`);

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`No se entiende lo que contestó Docker: ${text.slice(0, 200) || "(nada)"}`);
  }
}
