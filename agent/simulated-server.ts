import { ActionError } from "./action-error.ts";
import {
  type ActivityItem, type ActivityKind, type ConsoleLine, type ConsoleLineKind, type MetricsRange, type MetricsSample, type MinecraftServer,
  type Player, type ServerEvent, type ServerProblem, type ServerState, type ServerStatus, SHUTDOWN_NOTICE_SECONDS, type Whitelist,
} from "./minecraft-server.ts";
import { addActivity, addConsoleLine, addSample } from "./recent.ts";
import {
  CHAT, inventedActivity, inventedConsole, inventedHistory, inventedLastHour, inventedPlayers, inventedSample, LAG_WARNING, RCON_EVERY_SECONDS,
  RCON_QUERY, seededRandom,
} from "./simulated-world.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const MAX_PLAYERS = 20;
const SECONDS_TO_STOP = 3;
const SECONDS_TO_START = 6;
const METRICS_EVERY = 2 * SECOND;
/** Con menos TPS que esto, el server avisa que se está atrasando. */
const LAG_TPS = 18;

/** Por qué no se puede prender, apagar ni mandar nada en cada estado. */
const REASONS: Record<ServerState, string> = {
  running: "El server ya está prendido.",
  starting: "El server todavía está prendiendo.",
  stopping: "El server está guardando el mundo.",
  stopped: "El server está apagado.",
  problem: "El server tiene problemas y no está prendido.",
};

/** Un server de mentira, para la demo y para desarrollar sin tocar el de verdad. */
export class SimulatedServer implements MinecraftServer {
  readonly readOnly: boolean;
  readonly #seed: number;
  readonly #random: () => number;
  readonly #listeners = new Set<(event: ServerEvent) => void>();
  #now: number;
  /** Los segundos que pasaron desde que se creó. */
  #ticks = 0;
  #state: ServerState = "running";
  #since: number;
  #countdown = 0;
  #restarting = false;
  #problem: ServerProblem | null = null;
  #crashedAt: number | null = null;
  #pendingShutdown: ServerStatus["shutdown"] = null;
  #nextStartFails = false;
  #nextStopHangs = false;
  #players: Player[];
  #whitelist: Whitelist = { enabled: false, names: [] };
  #console: ConsoleLine[] = [];
  #nextLineId = 1;
  #activity: ActivityItem[];
  /** Las de la última hora: lo inventado antes de arrancar y lo que se midió después. */
  #samples: MetricsSample[];

  constructor(options: { seed: number; now?: number; readOnly?: boolean }) {
    this.readOnly = options.readOnly ?? false;
    this.#seed = options.seed;
    this.#random = seededRandom(options.seed);
    this.#now = options.now ?? Date.now();
    this.#since = this.#now - 4 * HOUR - 56 * MINUTE;
    this.#players = inventedPlayers(this.#now);
    this.#activity = inventedActivity(this.#since, this.#players);
    this.#samples = inventedLastHour(this.#now, this.#seed, this.#players);
    for (const line of inventedConsole(this.#since, this.#now, this.#activity, this.#seed)) {
      this.#console = addConsoleLine(this.#console, { id: this.#nextLineId++, ...line });
    }
  }

  /** Avanza un segundo. */
  tick() {
    this.#now += SECOND;
    this.#ticks++;
    if (this.#countdown > 0 && --this.#countdown === 0) this.#finishTransition();
    if (this.#pendingShutdown && this.#now >= this.#pendingShutdown.at) this.#saveAndStop(this.#pendingShutdown.restart);
    if (this.#state === "running") this.#live();
  }

  async status() {
    return this.#status();
  }

  #status(): ServerStatus {
    return {
      state: this.#state,
      now: this.#now,
      since: this.#since,
      problem: this.#problem,
      crashedAt: this.#crashedAt,
      shutdown: this.#pendingShutdown,
      version: "Paper 26.4",
      playersOnline: this.#online().length,
      maxPlayers: MAX_PLAYERS,
      memoryLimitMb: 4096,
      stopLimitMs: 6 * MINUTE,
      simulated: true,
      readOnly: this.readOnly,
    };
  }

  async start() {
    this.#rejectDuringNotice();
    if (this.#state !== "stopped" && this.#problem !== "start_failed") throw new ActionError("invalid_state", REASONS[this.#state]);
    this.#crashedAt = null;
    this.#boot();
  }

  async stop() {
    this.#requestShutdown(false);
  }

  async restart() {
    this.#requestShutdown(true);
  }

  /** Hace entrar a un jugador conocido, sin esperar a que se le ocurra solo. */
  join(name: string) {
    this.#requireRunning();
    const player = this.#find(name);
    if (player.status !== "offline") throw new ActionError("invalid_state", `${name} no puede entrar.`);
    this.#join(player);
  }

  /** Hace que un jugador conectado escriba en el chat. */
  chat(name: string, message: string) {
    if (this.#find(name).status !== "online") throw new ActionError("invalid_state", `${name} no está conectado.`);
    this.#print("chat", message, name);
  }

  /** Se corta de golpe, sin guardar ni avisar. Igual que el verdadero, vuelve a prender solo, salvo que ya se hubiera pedido apagarlo. */
  crash() {
    this.#requireRunning();
    const staysOff = this.#pendingShutdown?.restart === false;
    this.#pendingShutdown = null;
    this.#record("crashed");
    if (staysOff) this.#enter("stopped");
    else {
      this.#crashedAt = this.#now;
      this.#boot();
    }
    for (const player of this.#online()) this.#update(player, { status: "offline", since: this.#now });
  }

  failNextStart() {
    this.#nextStartFails = true;
  }

  hangNextStop() {
    this.#nextStopHangs = true;
  }

  async consoleHistory() {
    return [...this.#console];
  }

  async sendCommand(command: string) {
    this.#requireRunning();
    this.#print("command", command);
    const [name = "", ...rest] = command.replace(/^\//, "").split(" ");
    switch (name.toLowerCase()) {
      case "list": {
        const names = this.#online().map((player) => player.name);
        return this.#print("info", `There are ${names.length} of a max of ${MAX_PLAYERS} players online: ${names.join(", ")}`);
      }
      case "tps":
        return this.#print("info", "TPS from last 1m, 5m, 15m: 19.9, 19.9, 20.0");
      case "say":
        return this.#print("info", `[Server] ${rest.join(" ")}`);
      case "save-all":
        return this.#print("info", "Saved the game");
      case "stop":
        return this.stop();
      case "restart":
        return this.restart();
      case "simular":
        return this.#simulate(rest.join(" "));
      default:
        return this.#print("info", "Unknown or incomplete command (este server es simulado)");
    }
  }

  async players() {
    return this.#players.map((player) => ({ ...player }));
  }

  async kick(name: string) {
    const player = this.#find(name);
    if (player.status !== "online") throw new ActionError("invalid_state", `${name} no está conectado.`);
    this.#leave(player);
  }

  async ban(name: string, options: { withIp: boolean }) {
    const player = this.#find(name);
    if (player.status === "banned") throw new ActionError("invalid_state", `${name} ya está baneado.`);
    if (player.status === "online") this.#leave(player);
    this.#update(player, { status: "banned", since: this.#now, ipBanned: options.withIp });
  }

  async unban(name: string) {
    const player = this.#find(name);
    if (player.status !== "banned") throw new ActionError("invalid_state", `${name} no está baneado.`);
    this.#update(player, { status: "offline", since: this.#now, ipBanned: false });
  }

  async whitelist() {
    return { enabled: this.#whitelist.enabled, names: [...this.#whitelist.names] };
  }

  async setWhitelistEnabled(enabled: boolean) {
    this.#whitelist.enabled = enabled;
  }

  async addToWhitelist(name: string) {
    if (!this.#whitelist.names.includes(name)) this.#whitelist.names.push(name);
  }

  async removeFromWhitelist(name: string) {
    this.#whitelist.names = this.#whitelist.names.filter((other) => other !== name);
  }

  async activity() {
    return [...this.#activity];
  }

  async metricsHistory(range: MetricsRange) {
    if (range === "1h") return [...this.#samples];
    return inventedHistory(range, this.#now, this.#seed);
  }

  subscribe(listener: (event: ServerEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Comandos que solo existen en la demo, para ver cómo muestra el panel lo que sale mal. */
  #simulate(what: string) {
    switch (what) {
      case "caida":
        return this.crash();
      case "arranque fallido":
        this.failNextStart();
        return this.crash();
      case "apagado trabado":
        this.hangNextStop();
        return this.#print("info", "El próximo apagado no va a terminar.");
      default:
        return this.#print("info", "Se puede simular: caida, arranque fallido, apagado trabado");
    }
  }

  #emit(event: ServerEvent) {
    for (const listener of this.#listeners) listener(event);
  }

  /** Un segundo de vida: alguien entra, sale o escribe en el chat. */
  #live() {
    const online = this.#online();
    if (this.#random() < 1 / (online.length === 0 ? 4 : 40)) {
      const waiting = this.#pick(this.#players.filter((player) => player.status === "offline" && this.#mayEnter(player)));
      if (waiting) this.#join(waiting);
    }
    if (online.length > 1 && this.#random() < 1 / 120) this.#leave(this.#pick(online)!);
    if (this.#random() < 1 / 7) {
      const speaker = this.#pick(this.#online());
      if (speaker) this.chat(speaker.name, this.#pick(CHAT)!);
    }
    if (this.#now % METRICS_EVERY < SECOND) {
      const sample = inventedSample(this.#now, this.#online().length, this.#random);
      this.#samples = addSample(this.#samples, sample);
      this.#emit({ type: "metrics", sample });
      if (sample.tps !== null && sample.tps < LAG_TPS) this.#print("warning", LAG_WARNING);
    }
    if (this.#ticks % RCON_EVERY_SECONDS === 0) for (const text of RCON_QUERY) this.#print("rcon", text);
  }

  #join(player: Player) {
    this.#update(player, { status: "online", since: this.#now });
    this.#print("join", `${player.name} joined the game`, player.name);
    this.#record("join", player.name);
  }

  #leave(player: Player) {
    this.#update(player, { status: "offline", since: this.#now });
    this.#print("leave", `${player.name} left the game`, player.name);
    this.#record("leave", player.name);
  }

  #update(player: Player, changes: Partial<Player>) {
    Object.assign(player, changes);
    this.#emit({ type: "players", players: this.#players.map((other) => ({ ...other })) });
    this.#emit({ type: "status", status: this.#status() });
  }

  #mayEnter(player: Player) {
    return !this.#whitelist.enabled || this.#whitelist.names.includes(player.name);
  }

  #print(kind: ConsoleLineKind, text: string, player?: string) {
    const line: ConsoleLine = { id: this.#nextLineId++, at: this.#now, kind, text, ...(player && { player }) };
    this.#console = addConsoleLine(this.#console, line);
    this.#emit({ type: "console", line });
  }

  #record(kind: ActivityKind, player?: string) {
    const latest: ActivityItem = { id: this.#activity.at(-1)!.id + 1, at: this.#now, kind, ...(player && { player }) };
    this.#activity = addActivity(this.#activity, latest);
    this.#emit({ type: "activity", item: latest });
  }

  /** Con gente jugando avisa y espera; si no hay nadie, apaga en el momento. */
  #requestShutdown(restart: boolean) {
    this.#rejectDuringNotice();
    if (this.#problem !== "stop_stuck") this.#requireRunning();
    if (this.#online().length === 0) return this.#saveAndStop(restart);
    this.#print("info", `[Server] El server se ${restart ? "reinicia" : "apaga"} en ${SHUTDOWN_NOTICE_SECONDS} segundos.`);
    this.#pendingShutdown = { at: this.#now + SHUTDOWN_NOTICE_SECONDS * SECOND, restart };
    this.#emit({ type: "status", status: this.#status() });
  }

  #saveAndStop(restart: boolean) {
    this.#pendingShutdown = null;
    this.#restarting = restart;
    this.#crashedAt = null;
    this.#print("info", "Stopping the server");
    for (const player of this.#online()) this.#leave(player);
    this.#print("info", "Saving worlds");
    this.#enter("stopping", SECONDS_TO_STOP);
  }

  #rejectDuringNotice() {
    if (!this.#pendingShutdown) return;
    throw new ActionError("invalid_state", `El server ya está por ${this.#pendingShutdown.restart ? "reiniciarse" : "apagarse"}.`);
  }

  #boot() {
    this.#print("info", "Starting minecraft server");
    this.#enter("starting", SECONDS_TO_START);
  }

  #finishTransition() {
    if (this.#state === "starting" && this.#nextStartFails) {
      this.#nextStartFails = false;
      this.#enter("problem", 0, "start_failed");
    } else if (this.#state === "stopping" && this.#nextStopHangs) {
      this.#nextStopHangs = false;
      this.#restarting = false;
      this.#enter("problem", 0, "stop_stuck");
    } else if (this.#state === "starting") {
      this.#print("info", 'Done (5.932s)! For help, type "help"');
      this.#enter("running");
    } else if (this.#restarting) {
      this.#restarting = false;
      this.#record("stopped");
      this.#boot();
    } else {
      this.#enter("stopped");
    }
  }

  #enter(state: ServerState, seconds = 0, problem: ServerProblem | null = null) {
    this.#state = state;
    this.#problem = problem;
    this.#since = this.#now;
    this.#countdown = seconds;
    this.#emit({ type: "status", status: this.#status() });
    if (problem) this.#record(problem);
    else if (state === "running") this.#record("started");
    else if (state === "stopped") this.#record("stopped");
  }

  #requireRunning() {
    if (this.#state !== "running") throw new ActionError("invalid_state", REASONS[this.#state]);
  }

  #online() {
    return this.#players.filter((player) => player.status === "online");
  }

  #find(name: string) {
    const player = this.#players.find((other) => other.name === name);
    if (!player) throw new ActionError("not_found", `${name} nunca jugó en este server.`);
    return player;
  }

  #pick<T>(items: T[]): T | undefined {
    return items[Math.floor(this.#random() * items.length)];
  }
}
