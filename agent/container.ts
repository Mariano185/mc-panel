import { once } from "node:events";
import { BlockList, isIPv6 } from "node:net";
import { type ContainerOptions, containerTemplate, JAVA_IMAGE } from "./container-template.ts";
import { Docker, TIMEOUT_MS } from "./docker.ts";
import type { Service } from "./service.ts";
import type { Usage } from "./usage.ts";

/** Lo que puede tardar en guardar el mundo antes de decir que el apagado no termina. */
const STOP_LIMIT_MS = 3 * 60_000;
/** Menos de lo que el panel espera al agente. */
const TYPING_LIMIT_MS = 3000;
/** Los códigos con los que termina un server que cerró bien: solo, o porque se lo pidieron (143 es lo que da Java). */
const CLOSED_WELL = [0, 143];
/** El sistema lo cortó de golpe. */
const KILLED = 137;

/** Las redes en las que está un contenedor prendido. */
type Networks = Record<string, { Gateway?: string; IPPrefixLen?: number; IPv6Gateway?: string; GlobalIPv6PrefixLen?: number }>;

/** Lo que se usa de lo que contesta Docker sobre un contenedor. */
interface Inspected {
  Id: string;
  RestartCount: number;
  NetworkSettings?: { Networks?: Networks; Ports?: Record<string, { HostPort: string }[] | null> };
  Config?: { OpenStdin?: boolean; StdinOnce?: boolean };
  State: { Status: string; ExitCode: number; Error?: string; OOMKilled: boolean; StartedAt: string; FinishedAt: string };
}

/** La señal con la que se pide que cierre. Hay otras que no lo apagan. */
const STOP_SIGNAL = "15";

/** Lo que se usa del aviso de que alguien le mandó una señal. */
interface Signal {
  timeNano?: number;
  Actor?: { Attributes?: { signal?: string } };
}

/** Lo que se usa de lo que gasta. Falta lo que Docker no tiene permiso para medir. */
interface Stats {
  memory_stats?: { usage?: number; stats?: { file?: number } };
  /** En nanosegundos. */
  cpu_stats?: { cpu_usage?: { total_usage?: number } };
}

/** No se le puede escribir: está apagado, o se está volviendo a prender. */
export class ServerOff extends Error {}

/** El contenedor no se creó con la plantilla: Docker acepta lo que se le escriba y lo tira, o cierra la entrada después de la primera vez. */
export class NoInput extends Error {}

/** Se le escribió, pero no hay cómo saber si le llegó. */
export class NotConfirmed extends Error {}

/** El contenedor donde corre el server. */
export class ServerContainer {
  readonly #docker: Docker;
  readonly #name: string;
  readonly #timeoutMs: number;
  /** Termina cuando se escribió lo último que se mandó. */
  #typing: Promise<void> = Promise.resolve();
  readonly #warn: (message: string) => void;
  /** Desde cuándo se lo está prendiendo, si se lo pidió el agente. */
  #startingSince: number | null = null;
  /** Lo que se le está pidiendo a Docker para apagarlo, y desde cuándo. */
  #closing: { restart: boolean; since: number } | null = null;
  /** Termina con el reinicio que Docker está haciendo, si hay uno. */
  #restarted: Promise<void> | null = null;
  /** Cuándo no se lo pudo prender, o se dejó de intentar. */
  #failedAt: number | null = null;
  /** Si se lo está apagando porque no arranca. */
  #givingUp = false;
  #gaveUp: Promise<void> = Promise.resolve();
  /** Si ya avisó que no existe. */
  #toldMissing = false;
  /** Las direcciones de las redes de Docker en las que estaba la última vez que se lo vio prendido. null si no se sabe. */
  #networks: BlockList | null = null;
  /** Los puertos de esta máquina que llevan al server. */
  #ports: string[] = [];

  constructor({ socketPath, name, timeoutMs = TIMEOUT_MS, warn = console.error }: { socketPath: string; name: string; timeoutMs?: number; warn?: (message: string) => void }) {
    this.#docker = new Docker(socketPath, timeoutMs);
    this.#name = name;
    this.#timeoutMs = timeoutMs;
    this.#warn = warn;
  }

  get #path() {
    return `/containers/${encodeURIComponent(this.#name)}`;
  }

  /** Cómo está. Ante algo que no se entiende falla: es preferible no saber a mostrar un estado inventado. */
  async look(): Promise<Service> {
    const service = await this.#look();
    if (this.#givingUp && this.#startingSince === null) return { ...service, state: "failed", timedOut: false, offAt: this.#failedAt };
    if (service.state !== "inactive" && service.state !== "failed") {
      // Si anda, lo haya prendido quien lo haya prendido, lo que salió mal antes ya no importa.
      if (service.state === "active") this.#failedAt = null;
      return service;
    }
    // Docker todavía no lo prendió, o no pudo.
    if (this.#closing?.restart) return { ...service, state: "activating", startedAt: service.offAt };
    if (this.#startingSince !== null) return { ...service, state: "activating", startedAt: this.#startingSince };
    if (this.#failedAt !== null) return { ...service, state: "failed", timedOut: false, offAt: this.#failedAt };
    return service;
  }

  /** Si una IP es de Docker o de esta máquina, o puede serlo. Según cómo Docker abra los puertos, el server ve a todos con esa. */
  isShared(address: string): boolean {
    return !this.#networks || this.#networks.check(address, isIPv6(address) ? "ipv6" : "ipv4");
  }

  /** Si ese puerto de esta máquina lleva al server, y no a otro programa. */
  opens(port: number): boolean {
    return this.#ports.includes(String(port));
  }

  async #look(): Promise<Service> {
    const found = await this.#docker.get(`${this.#path}/json`);
    if (found === null) {
      if (!this.#toldMissing) this.#warn(`El contenedor ${this.#name} no existe. Hasta que se cree, el server figura apagado.`);
      this.#toldMissing = true;
      return OFF;
    }
    this.#toldMissing = false;
    const { Id: id, RestartCount: restarts, State, NetworkSettings } = checked(found);
    this.#ports = Object.values(NetworkSettings?.Ports ?? {}).flatMap((opened) => opened ?? []).map(({ HostPort }) => HostPort);
    if (State.Status === "running") this.#networks = networksOf(NetworkSettings?.Networks ?? {});
    const [startedAt, finishedAt] = [parseTime(State.StartedAt), parseTime(State.FinishedAt)];
    const service: Service = { ...OFF, restarts, startedAt, activeAt: startedAt, endedAt: finishedAt, offAt: finishedAt };
    switch (State.Status) {
      case "running":
      case "paused": {
        const askedAt = startedAt === null ? null : ((await this.#stopAsked(id, startedAt)) ?? this.#closingSince(startedAt));
        const running: Service = { ...service, state: "active", usageOf: id };
        return askedAt === null ? running : { ...running, state: "deactivating", requested: true, endedAt: askedAt };
      }
      // Se cortó, y Docker espera un poco antes de volver a prenderlo.
      case "restarting":
        return { ...service, state: "activating", startedAt: finishedAt };
      case "removing":
        return service;
      case "created":
      case "exited":
      case "dead": {
        // No lo pudo ni prender, por ejemplo porque el puerto está ocupado.
        if (State.Error) return { ...service, state: "failed" };
        if (CLOSED_WELL.includes(State.ExitCode)) return service;
        return { ...service, state: "failed", timedOut: State.ExitCode === KILLED && !State.OOMKilled };
      }
      default:
        return misunderstood(State.Status);
    }
  }

  /**
   * Lo crea, apagado, con la plantilla. Solo en un Docker sin root: en uno con root, el server tendría todos los permisos
   * sobre su carpeta y el agente sobre la máquina.
   */
  async create(options: ContainerOptions): Promise<void> {
    const info = (await this.#docker.get("/info")) as { SecurityOptions?: string[] } | null;
    if (!info?.SecurityOptions?.includes("name=rootless")) throw new Error("Docker tiene que correr sin root.");
    const create = () => this.#docker.post(`/containers/create?name=${encodeURIComponent(this.#name)}`, { body: containerTemplate(options) });
    if (await create()) return;
    // Lo que le puede faltar es la imagen de Java: hay que bajarla, y tarda.
    await this.#docker.pull(JAVA_IMAGE);
    if (!(await create())) throw new Error("Falta la imagen de Java.");
  }

  /** Lo prende, y si no existe antes lo crea. Termina cuando arrancó el proceso, no el juego: mientras tanto figura prendiendo, y si sale mal, que no pudo. */
  async start(options: () => Promise<ContainerOptions>): Promise<void> {
    this.#startingSince = Date.now();
    this.#failedAt = null;
    try {
      // Docker puede tardar unos segundos en dejar de intentar: prenderlo antes no serviría.
      await this.#gaveUp;
      const start = () => this.#docker.post(`${this.#path}/start`);
      if (await start()) return;
      await this.create(await options());
      if (!(await start())) throw new Error(`El contenedor ${this.#name} no existe.`);
    } catch (error) {
      this.#failedAt = Date.now();
      throw error;
    } finally {
      this.#startingSince = null;
    }
  }

  /**
   * Le pide que cierre, y termina cuando cerró. Espera lo que tarde en guardar, sin límite: nunca se lo corta a la fuerza.
   * Una vez que lo recibió, Docker lo termina solo, aunque se corte el agente. Queda apagado también si se reinicia la máquina.
   */
  stop = async () => {
    const restarted = this.#restarted;
    await this.#close(false);
    if (!restarted) return;
    // Si había un reinicio esperando, Docker lo termina igual: lo vuelve a prender, y hay que apagarlo de nuevo.
    await restarted;
    await this.#close(false);
  };

  /** Igual que apagarlo, y Docker lo vuelve a prender. */
  restart = () => {
    const restarted = this.#close(true);
    this.#restarted = restarted.catch(() => {}).finally(() => (this.#restarted = null));
    return restarted;
  };

  /** Deja de intentar: Docker lo volvería a prender para siempre. Desde ya figura que no pudo arrancar. */
  giveUp(): Promise<void> {
    this.#failedAt = Date.now();
    this.#givingUp = true;
    const stopped = this.stop().finally(() => (this.#givingUp = false));
    this.#gaveUp = stopped.catch(() => {});
    return stopped;
  }

  async #close(restart: boolean): Promise<void> {
    const closing = { restart, since: Date.now() };
    this.#closing = closing;
    try {
      if (!(await this.#docker.post(`${this.#path}/${restart ? "restart" : "stop"}?t=-1`))) throw new Error(`El contenedor ${this.#name} no existe.`);
    } finally {
      if (this.#closing === closing) this.#closing = null;
    }
  }

  /** Recién pedido, Docker puede no haberlo anotado todavía. Si el server prendió después, ya es otra vez. */
  #closingSince(startedAt: number): number | null {
    return this.#closing && this.#closing.since >= startedAt ? this.#closing.since : null;
  }

  /** Escribe una línea en la entrada del server, como si alguien la tipeara. De a una: así dos a la vez no se mezclan. */
  type(line: string): Promise<void> {
    if (/[\r\n]/.test(line)) throw new Error("Va una sola línea por vez.");
    // El tiempo corre desde que se pidió: si Docker se cuelga, los que esperan su turno no se mandan mucho después.
    const signal = AbortSignal.timeout(Math.min(this.#timeoutMs, TYPING_LIMIT_MS));
    const typed = this.#typing.then(() => this.#type(line, signal));
    this.#typing = typed.catch(() => {});
    return typed;
  }

  async #type(line: string, signal: AbortSignal) {
    const input = await this.#docker.attach(encodeURIComponent(this.#name), signal);
    if (!input) throw new ServerOff();
    try {
      // Lo que se le escribe a uno apagado queda esperando, y le llega apenas prende. Por eso se mira ya conectado.
      const since = await this.#runningSince(signal);
      if (since === null) throw new ServerOff();
      const passedOn = once(input, "close", { signal });
      input.resume().end(`${line}\n`);
      // La conexión también se cierra si justo se apagó el server o Docker: solo le llegó si sigue siendo el mismo.
      const same = passedOn.then(async () => (await this.#runningSince(signal)) === since);
      if (!(await same.catch(() => false))) throw new NotConfirmed();
    } finally {
      input.on("error", () => {}).destroy();
    }
  }

  /** Desde cuándo está prendido, o null si no lo está. */
  async #runningSince(signal: AbortSignal): Promise<string | null> {
    const found = await this.#docker.get(`${this.#path}/json`, signal);
    if (found === null) return null;
    const { Config, State } = checked(found);
    if (!Config?.OpenStdin || Config.StdinOnce) throw new NoInput();
    return State.Status === "running" ? State.StartedAt : null;
  }

  /** Lo que gasta ahora. Docker lo saca del mismo lado que el agente cuando mira un servicio. */
  async usage(id: string): Promise<Usage> {
    const stats = (await this.#docker.get(`/containers/${id}/stats?stream=false&one-shot=true`)) as Stats | null;
    const [memory, cached, cpu] = [stats?.memory_stats?.usage, stats?.memory_stats?.stats?.file, stats?.cpu_stats?.cpu_usage?.total_usage];
    if (memory === undefined || cached === undefined || cpu === undefined) throw new Error("Docker no dice cuánta memoria o procesador usa el server.");
    return { memoryBytes: memory - cached, cpuUsec: cpu / 1000 };
  }

  /** Mientras se apaga, Docker sigue diciendo que está prendido. Lo que se sabe es que alguien se lo pidió. */
  async #stopAsked(id: string, startedAt: number): Promise<number | null> {
    const signals = (await this.#docker.events(id, "kill", startedAt)) as Signal[];
    const asked = signals.find(({ Actor }) => Actor?.Attributes?.signal === STOP_SIGNAL);
    if (!asked) return null;
    return typeof asked.timeNano === "number" ? Math.floor(asked.timeNano / 1e6) : misunderstood(JSON.stringify(asked));
  }
}

const OFF: Service = { state: "inactive", requested: false, restarts: 0, timedOut: false, startedAt: null, activeAt: null, endedAt: null, offAt: null, stopLimitMs: STOP_LIMIT_MS, usageOf: null };

/** Sus direcciones y las de esta máquina, o null si no dicen cuáles son. */
function networksOf(networks: Networks): BlockList | null {
  const list = new BlockList();
  list.addSubnet("127.0.0.0", 8, "ipv4");
  list.addAddress("::1", "ipv6");
  for (const { Gateway, IPPrefixLen, IPv6Gateway, GlobalIPv6PrefixLen } of Object.values(networks)) {
    if (Gateway) list.addSubnet(Gateway, IPPrefixLen ?? 32, "ipv4");
    if (IPv6Gateway) list.addSubnet(IPv6Gateway, GlobalIPv6PrefixLen ?? 128, "ipv6");
  }
  return Object.values(networks).some(({ Gateway }) => Gateway) ? list : null;
}

function misunderstood(what: string): never {
  throw new Error(`No se entiende lo que contestó Docker: ${what}`);
}

function checked(found: unknown): Inspected {
  const { Id, RestartCount, State } = (found ?? {}) as Partial<Inspected>;
  if (typeof Id !== "string" || typeof RestartCount !== "number" || typeof State?.Status !== "string" || typeof State.ExitCode !== "number") return misunderstood("falta el estado del contenedor.");
  return found as Inspected;
}

/** Docker escribe el año 1 cuando todavía no pasó. */
function parseTime(text: string): number | null {
  if (text.startsWith("0001-")) return null;
  const at = Date.parse(text);
  return Number.isNaN(at) ? misunderstood(`hora ${text}`) : at;
}
