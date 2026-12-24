import { ActionError } from "./action-error.ts";
import type {
  ConsoleLine, ConsoleLineKind, MetricsRange, MinecraftServer, Player, ServerEvent, ServerState, ServerStatus, Whitelist,
} from "./minecraft-server.ts";
import { CHAT, inventedHistory, inventedPlayers, inventedSample, seededRandom } from "./simulated-world.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const MAX_PLAYERS = 20;
const SECONDS_TO_STOP = 3;
const SECONDS_TO_START = 6;
const CONSOLE_LINES = 500;
const METRICS_EVERY = 2 * SECOND;

/** Un server de mentira, para la demo y para desarrollar sin tocar el de verdad. */
export class SimulatedServer implements MinecraftServer {
  readonly #seed: number;
  readonly #random: () => number;
  readonly #listeners = new Set<(event: ServerEvent) => void>();
  #now: number;
  #state: ServerState = "running";
  #since: number;
  #countdown = 0;
  #restarting = false;
  #players: Player[];
  #whitelist: Whitelist = { enabled: false, names: [] };
  #console: ConsoleLine[] = [];
  #nextLineId = 1;

  constructor(options: { seed: number; now?: number }) {
    this.#seed = options.seed;
    this.#random = seededRandom(options.seed);
    this.#now = options.now ?? Date.now();
    this.#since = this.#now - 4 * HOUR - 56 * MINUTE;
    this.#players = inventedPlayers(this.#now);
  }

  /** Avanza un segundo. */
  tick() {
    this.#now += SECOND;
    if (this.#countdown > 0 && --this.#countdown === 0) this.#finishTransition();
    if (this.#state === "running") this.#live();
  }

  async status() {
    return this.#status();
  }

  #status(): ServerStatus {
    return {
      state: this.#state,
      since: this.#since,
      version: "Paper 26.4",
      playersOnline: this.#online().length,
      maxPlayers: MAX_PLAYERS,
      memoryLimitMb: 4096,
      simulated: true,
    };
  }

  async start() {
    if (this.#state !== "stopped") throw new ActionError("invalid_state", "El server no está apagado.");
    this.#print("info", "Starting minecraft server");
    this.#enter("starting", SECONDS_TO_START);
  }

  async stop() {
    this.#requireRunning();
    this.#print("info", "Stopping the server");
    for (const player of this.#online()) this.#leave(player);
    this.#print("info", "Saving worlds");
    this.#enter("stopping", SECONDS_TO_STOP);
  }

  async restart() {
    await this.stop();
    this.#restarting = true;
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

  async metricsHistory(range: MetricsRange) {
    return inventedHistory(range, this.#now, this.#seed);
  }

  subscribe(listener: (event: ServerEvent) => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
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
      if (speaker) {
        const message = this.#pick(CHAT)!;
        this.#print("chat", message, speaker.name);
      }
    }
    if (this.#now % METRICS_EVERY < SECOND) {
      this.#emit({ type: "metrics", sample: inventedSample(this.#now, this.#online().length, this.#random) });
    }
  }

  #join(player: Player) {
    this.#update(player, { status: "online", since: this.#now });
    this.#print("join", `${player.name} joined the game`, player.name);
  }

  #leave(player: Player) {
    this.#update(player, { status: "offline", since: this.#now });
    this.#print("leave", `${player.name} left the game`, player.name);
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
    this.#console.push(line);
    if (this.#console.length > CONSOLE_LINES) this.#console.shift();
    this.#emit({ type: "console", line });
  }

  #finishTransition() {
    if (this.#state === "starting") {
      this.#print("info", 'Done (5.932s)! For help, type "help"');
      this.#enter("running");
    } else if (this.#restarting) {
      this.#restarting = false;
      this.#print("info", "Starting minecraft server");
      this.#enter("starting", SECONDS_TO_START);
    } else {
      this.#enter("stopped");
    }
  }

  #enter(state: ServerState, seconds = 0) {
    this.#state = state;
    this.#since = this.#now;
    this.#countdown = seconds;
    this.#emit({ type: "status", status: this.#status() });
  }

  #requireRunning() {
    if (this.#state !== "running") throw new ActionError("invalid_state", "El server no está prendido.");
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
