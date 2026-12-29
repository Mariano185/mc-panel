import { ActionError } from "./action-error.ts";
import { activityPage, delivered, latestActivity } from "./activity-page.ts";
import { cheatPage } from "./cheat-page.ts";
import {
  type ActivityItem, type ActivityKind, type ActivityQuery, type Amounts, type BlockWork, type Cheat, type CheatDetail, type CheatPage, type CheatQuery, type ConsoleLine, type ConsoleLineKind, type GameMode, type HistoryRange, type IpBan, type MetricsSample,
  type MinecraftServer, type Player, type PanelAction, type PluginState, type ServerEvent, type ServerProblem, type ServerState, type ServerStatus, SHUTDOWN_NOTICE_SECONDS, type TypedCommand, type UsageHistory, type UsedCommand,
  type Whitelist,
} from "./minecraft-server.ts";
import { isCheatMode, MODE_NAMES } from "./game-modes.ts";
import { ipBanReason, isIpBanOf } from "./ip-bans.ts";
import { playersIn } from "./pages.ts";
import { sameName } from "./params.ts";
import { RANGE_LENGTH } from "./ranges.ts";
import { addConsoleLine, addSample, LATEST_ITEMS, nextId } from "./recent.ts";
import { hideAddresses } from "./server-log.ts";
import { describeOp } from "./op-text.ts";
import { answerCommand, type Game } from "./simulated-commands.ts";
import {
  CHAT, inventedActivity, inventedAddress, inventedCheats, inventedCommand, inventedConsole, inventedLastHour, inventedLoot, inventedMinutes, inventedPlayers, inventedSample, inventedWork, INVENTED_OPS, LAG_WARNING,
  RCON_EVERY_SECONDS, RCON_QUERY, seededRandom,
} from "./simulated-world.ts";
import { addToMinute, summarizeUsage } from "./usage-history.ts";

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

function addAmounts(some: Amounts, others: Amounts = {}): Amounts {
  const sum = { ...others };
  for (const [name, amount] of Object.entries(some)) sum[name] = (sum[name] ?? 0) + amount;
  return sum;
}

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
  /** La IP desde la que entró cada uno la última vez, de los que aparecen en el registro. */
  readonly #addresses = new Map<string, string>();
  /** Las IPs baneadas, con su motivo. */
  readonly #bannedIps = new Map<string, string>();
  #whitelist: Whitelist = { enabled: false, names: [] };
  #console: ConsoleLine[] = [];
  #nextLineId = 1;
  /** Lo de los últimos 30 días, de lo más viejo a lo más nuevo. */
  #activity: ActivityItem[];
  /** De la más vieja a la más nueva. */
  #cheats: Cheat[];
  #plugin: PluginState = "recording";
  /** Los que están en creativo o espectador, aunque hayan salido, y cuánto llevan jugado así hasta `since`. */
  readonly #cheating = new Map<string, { mode: GameMode; playedMs: number; since: number }>();
  /** Los bloques que lleva puestos y rotos cada uno en creativo: se anotan todos juntos, cuando lo deja. */
  readonly #work = new Map<string, BlockWork>();
  readonly #ops = new Set(INVENTED_OPS);
  /** Aparte del otro, para que inventar una trampa no cambie lo demás. */
  readonly #cheatRandom: () => number;
  /** Las de la última hora: lo inventado antes de arrancar y lo que se midió después. */
  #samples: MetricsSample[];
  /** Los minutos medidos desde el principio de esa hora, hasta 30 días. Los de antes se inventan recién cuando se piden. */
  readonly #minutes: MetricsSample[] = [];
  readonly #inventedUntil: number;
  readonly #firstStartedAt: number;
  readonly #game: Game = {
    disconnect: (name) => this.#leave(this.#find(name)),
    setBanned: (name, banned) => {
      const player = this.#find(name);
      if (banned && player.status === "online") this.#leave(player);
      this.#update(player, { status: banned ? "banned" : "offline", since: this.#now });
    },
    addressOf: (name) => this.#addresses.get(name),
    bannedIps: this.#bannedIps,
    banIp: (address, reason) => {
      this.#bannedIps.set(address, reason);
      for (const player of this.#online()) if (this.#addresses.get(player.name) === address) this.#leave(player);
      this.#emitPlayers();
    },
    pardonIp: (address) => {
      this.#bannedIps.delete(address);
      this.#emitPlayers();
    },
    setWhitelistEnabled: (enabled) => {
      this.#whitelist.enabled = enabled;
      this.#emitWhitelist();
    },
    setWhitelisted: (name, listed) => {
      const { names } = this.#whitelist;
      this.#whitelist.names = listed ? [...names, name] : names.filter((other) => other !== name);
      this.#emitWhitelist();
    },
  };

  constructor(options: { seed: number; now?: number; readOnly?: boolean }) {
    this.readOnly = options.readOnly ?? false;
    this.#seed = options.seed;
    this.#random = seededRandom(options.seed);
    this.#cheatRandom = seededRandom(options.seed + 1);
    this.#now = options.now ?? Date.now();
    this.#since = this.#firstStartedAt = this.#now - 4 * HOUR - 56 * MINUTE;
    this.#players = inventedPlayers(this.#now);
    // Del registro sale la IP de los que entraron desde que arrancó.
    for (const player of this.#players) if (player.status === "online" || (player.status === "offline" && player.since > this.#since)) this.#learnAddress(player);
    this.#activity = inventedActivity(this.#since, this.#players, this.#seed);
    this.#cheats = inventedCheats(this.#now, this.#activity, this.#seed);
    const last = this.#cheats.findLast(({ kind }) => kind === "mode")!;
    this.#cheating.set(last.player, { mode: "creative", playedMs: 0, since: last.at });
    this.#samples = inventedLastHour(this.#now, this.#seed, this.#players);
    for (const sample of this.#samples) this.#addToMinutes(sample);
    this.#inventedUntil = this.#minutes[0]!.at;
    for (const line of inventedConsole(this.#since, this.#now, this.#activity.filter(({ at }) => at >= this.#since), this.#seed)) {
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
      unnamedOnline: 0,
      maxPlayers: MAX_PLAYERS,
      memoryLimitMb: 4096,
      stopLimitMs: 6 * MINUTE,
      simulated: true,
      readOnly: this.readOnly,
      plugin: this.#plugin,
    };
  }

  async start() {
    this.#rejectDuringNotice();
    if (this.#state !== "stopped" && this.#problem !== "start_failed") throw new ActionError("invalid_state", REASONS[this.#state]);
    this.#crashedAt = null;
    this.#boot();
  }

  async stop(from?: TypedCommand) {
    this.#requestShutdown(false, from);
  }

  async restart(from?: TypedCommand) {
    this.#requestShutdown(true, from);
  }

  /**
   * Hace entrar a un jugador conocido, sin esperar a que se le ocurra solo. Si está baneado, o su IP, no puede;
   * tampoco si la lista blanca está prendida y no figura.
   */
  join(name: string) {
    this.#requireRunning();
    const player = this.#find(name);
    if (player.status !== "offline" || !this.#mayEnter(player)) throw new ActionError("invalid_state", `${name} no puede entrar.`);
    this.#join(player);
  }

  /** Hace que un jugador conectado escriba en el chat. */
  chat(name: string, message: string) {
    if (this.#find(name).status !== "online") throw new ActionError("invalid_state", `${name} no está conectado.`);
    this.#print("chat", message, name);
  }

  /** Le cambia el modo de juego a uno conectado, y lo anota como el plugin si es trampa. */
  setMode(name: string, mode: GameMode) {
    const player = this.#find(name);
    if (player.status !== "online") throw new ActionError("invalid_state", `${player.name} no está conectado.`);
    if (this.#plugin !== "recording") return;
    const before = this.#cheating.get(player.name);
    if (before ? mode === before.mode : !isCheatMode(mode)) return;
    const back = before && { from: before.mode, seconds: Math.floor((before.playedMs + this.#now - before.since) / SECOND) };
    this.#noteWork(player.name);
    if (isCheatMode(mode)) this.#cheating.set(player.name, { mode, playedMs: 0, since: this.#now });
    else this.#cheating.delete(player.name);
    this.#noteCheat(player.name, { kind: "mode", mode, ...back });
    this.#print("info", `${player.name} ${isCheatMode(mode) ? "se pasó" : "volvió"} a ${MODE_NAMES[mode]}`);
    this.#emitPlayers();
  }

  /** Uno que está en creativo saca algo de ahí. */
  take(name: string, items: Amounts) {
    if (this.#cheating.get(name)?.mode === "creative") this.#noteCheat(name, { kind: "take", items });
  }

  /** Uno que está en creativo pone y rompe bloques. */
  build(name: string, { placed, broken }: BlockWork) {
    if (this.#cheating.get(name)?.mode !== "creative") return;
    const before = this.#work.get(name);
    this.#work.set(name, { placed: addAmounts(placed, before?.placed), broken: addAmounts(broken, before?.broken) });
  }

  /** Los que tienen op. */
  get ops(): ReadonlySet<string> {
    return this.#ops;
  }

  /** Le da o le saca op a alguien. Si no lo hizo otro jugador, es desde la consola. */
  setOp(name: string, given: boolean, by?: string) {
    if (this.#ops.has(name) === given) return;
    if (given) this.#ops.add(name);
    else this.#ops.delete(name);
    if (this.#plugin !== "recording") return;
    const [player, op] = by ? [by, { kind: "op", given, to: name } as const] : [name, { kind: "op", given, console: true } as const];
    this.#noteCheat(player, op);
    this.#print("info", `${player} ${describeOp(player, op)}`);
  }

  /** Alguien que tiene op usa un comando de trampa. */
  useCommand(name: string, used: UsedCommand) {
    if (this.#plugin === "recording" && this.#ops.has(name) && this.#find(name).status === "online") this.#noteCheat(name, { kind: "command", ...used });
  }

  #noteWork(name: string) {
    const work = this.#work.get(name);
    if (work) this.#noteCheat(name, { kind: "blocks", ...work });
    this.#work.delete(name);
  }

  /** Deja de anotar las trampas. Si el plugin falta, es que nunca estuvo: tampoco hay nada de antes. */
  losePlugin(plugin: Exclude<PluginState, "recording">) {
    this.#plugin = plugin;
    if (plugin === "missing") this.#cheats = [];
    this.#cheating.clear();
    this.#work.clear();
    this.#emit({ type: "status", status: this.#status() });
    this.#emitPlayers();
  }

  #noteCheat(player: string, detail: CheatDetail) {
    const latest: Cheat = { id: this.#cheats.at(-1)!.id + 1, at: this.#now, player, ...detail };
    this.#cheats.push(latest);
    this.#emit({ type: "cheat", item: latest });
  }

  /** Se corta de golpe, sin guardar ni avisar. Igual que el verdadero, vuelve a prender solo, salvo que ya se hubiera pedido apagarlo. */
  crash() {
    this.#requireRunning();
    const staysOff = this.#pendingShutdown?.restart === false;
    this.#pendingShutdown = null;
    this.#record("crashed");
    // Al plugin no le dio tiempo de anotarlos.
    this.#work.clear();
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
    await answerCommand(command, { server: this, reply: (text) => this.#print("info", text), game: this.#game });
  }

  async players() {
    return this.#playerList();
  }

  /** Lo que se informa de cada uno. Las IPs no salen de acá. */
  #playerList(): Player[] {
    return this.#players.map((player) => ({
      ...player,
      ipKnown: this.#addresses.has(player.name),
      ipBan: this.#ipBan(player),
      ...(player.status === "online" && this.#cheating.get(player.name)?.mode === "creative" && { creative: true }),
    }));
  }

  /** Si su IP está baneada, y si ese ban es suyo: así se sabe qué se libera al sacarle el ban. */
  #ipBan(player: Player): IpBan {
    if (this.#ipBansOf(player.name).length > 0) return "own";
    return this.#ipBanned(player) ? "other" : null;
  }

  /** Las IPs baneadas con su nombre en el motivo. */
  #ipBansOf(name: string): string[] {
    return [...this.#bannedIps].filter(([, reason]) => isIpBanOf(reason, name)).map(([address]) => address);
  }

  #learnAddress(player: Player) {
    this.#addresses.set(player.name, inventedAddress(this.#players.indexOf(player)));
  }

  /** Como lo haría el agente con el server verdadero: escribe el comando en la consola. */
  async kick(name: string, { reason }: { reason?: string } = {}) {
    const player = this.#find(name);
    if (player.status !== "online") throw new ActionError("invalid_state", `${player.name} no está conectado.`);
    await this.sendCommand(withReason(`kick ${player.name}`, reason));
  }

  async ban(name: string, { withIp, reason }: { withIp: boolean; reason?: string }) {
    const player = this.#find(name);
    const address = this.#addresses.get(player.name);
    const ipBan = this.#ipBan(player);
    if (player.status === "banned") {
      throw new ActionError("invalid_state", alreadyBanned(player.name, { ipBan, couldAddIp: withIp && address !== undefined && ipBan === null }));
    }
    await this.sendCommand(withReason(`ban ${player.name}`, reason));
    // Si su IP ya está baneada, con otro motivo, queda como está: no hay nada que sumar.
    if (!withIp || !address || this.#bannedIps.has(address)) return { withIp: false };
    await this.sendCommand(`ban-ip ${address} ${ipBanReason(player.name, reason)}`);
    return { withIp: true };
  }

  async unban(name: string) {
    const player = this.#find(name);
    const addresses = this.#ipBansOf(player.name);
    if (player.status !== "banned" && addresses.length === 0) {
      const other = this.#ipBanned(player) ? " Su IP sí, por otro ban, que desde acá no se saca." : "";
      throw new ActionError("invalid_state", `${name} no está baneado.${other}`);
    }
    if (player.status === "banned") await this.sendCommand(`pardon ${player.name}`);
    for (const address of addresses) await this.sendCommand(`pardon-ip ${address}`);
  }

  async whitelist() {
    return this.#whitelistCopy();
  }

  #whitelistCopy(): Whitelist {
    return { enabled: this.#whitelist.enabled, names: [...this.#whitelist.names] };
  }

  /** Cómo figura en la lista, sin que cuenten las mayúsculas. */
  #whitelisted(name: string): string | undefined {
    return this.#whitelist.names.find((other) => sameName(other, name));
  }

  /** Como lo haría el agente con el server verdadero: escribe el comando en la consola. A los que están jugando no los echa. */
  async setWhitelistEnabled(enabled: boolean) {
    if (this.#whitelist.enabled === enabled) throw new ActionError("invalid_state", `La lista blanca ya está ${enabled ? "prendida" : "apagada"}.`);
    await this.sendCommand(`whitelist ${enabled ? "on" : "off"}`);
  }

  /** Cualquier nombre sirve, aunque nunca haya entrado. */
  async addToWhitelist(name: string) {
    const listed = this.#whitelisted(name);
    if (listed) throw new ActionError("invalid_state", `${listed} ya está en la lista blanca.`);
    await this.sendCommand(`whitelist add ${name}`);
  }

  async removeFromWhitelist(name: string) {
    if (!this.#whitelisted(name)) throw new ActionError("invalid_state", `${name} no está en la lista blanca.`);
    await this.sendCommand(`whitelist remove ${name}`);
  }

  recordAction({ kind, ...action }: PanelAction) {
    this.#record(kind, action);
  }

  async activity(commands?: boolean) {
    return latestActivity(this.#activity.toReversed(), commands);
  }

  async activityPage(query: ActivityQuery) {
    return activityPage(this.#activity.toReversed(), query);
  }

  async activityPlayers(commands?: boolean) {
    return playersIn(delivered(this.#activity.toReversed(), commands));
  }

  async cheats() {
    return this.#cheats.slice(-LATEST_ITEMS);
  }

  async cheatPage(query: CheatQuery): Promise<CheatPage> {
    return cheatPage(this.#cheats.toReversed(), query);
  }

  async cheatPlayers() {
    return playersIn(this.#cheats.toReversed());
  }

  async recentMetrics() {
    return [...this.#samples];
  }

  /** Lo inventado de antes, con sus huecos, y lo que se midió después. */
  async metricsHistory(range: HistoryRange): Promise<UsageHistory> {
    const to = this.#now;
    const before = inventedMinutes({ from: to - RANGE_LENGTH[range], to: this.#inventedUntil, startedAt: this.#firstStartedAt, seed: this.#seed });
    // Como el de verdad, tiene lo de los últimos 30 días.
    return summarizeUsage([...before, ...this.#minutes], { range, to, since: to - RANGE_LENGTH["30d"] });
  }

  #addToMinutes(sample: MetricsSample) {
    const last = this.#minutes.at(-1) ?? null;
    const minute = addToMinute(last, sample);
    if (minute === last) return;
    this.#minutes.push(minute);
    if (this.#minutes[0]!.at < this.#now - RANGE_LENGTH["30d"]) this.#minutes.shift();
  }

  subscribe(listener: (event: ServerEvent) => void): () => void {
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
      if (speaker) this.chat(speaker.name, this.#pick(CHAT)!);
    }
    for (const { name } of this.#online()) {
      const cheating = this.#cheating.has(name);
      if (this.#cheatRandom() < (cheating ? 1 / 240 : 1 / 900)) this.setMode(name, cheating ? "survival" : "creative");
      if (cheating && this.#cheatRandom() < 1 / 60) this.take(name, inventedLoot(this.#cheatRandom));
      if (this.#ops.has(name) && this.#cheatRandom() < 1 / 900) this.useCommand(name, inventedCommand(this.#cheatRandom));
      if (cheating && this.#cheatRandom() < 1 / 60) this.build(name, inventedWork(this.#cheatRandom));
    }
    if (this.#cheatRandom() < 1 / 1800) {
      const giver = this.#online().find(({ name }) => this.#ops.has(name))?.name;
      const other = this.#online().findLast(({ name }) => name !== giver)?.name;
      if (giver && other) this.setOp(other, !this.#ops.has(other), giver);
    }
    if (this.#now % METRICS_EVERY < SECOND) {
      const sample = inventedSample(this.#now, this.#online().length, this.#random);
      this.#samples = addSample(this.#samples, sample);
      this.#addToMinutes(sample);
      this.#emit({ type: "metrics", sample });
      if (sample.tps !== null && sample.tps < LAG_TPS) this.#print("warning", LAG_WARNING);
    }
    if (this.#ticks % RCON_EVERY_SECONDS === 0) for (const text of RCON_QUERY) this.#print("rcon", text);
  }

  #join(player: Player) {
    this.#learnAddress(player);
    this.#update(player, { status: "online", since: this.#now });
    this.#print("join", `${player.name} joined the game`, player.name);
    this.#record("join", { player: player.name });
    const cheating = this.#cheating.get(player.name);
    if (!cheating) return;
    cheating.since = this.#now;
    this.#noteCheat(player.name, { kind: "mode", mode: cheating.mode, joined: true });
    this.#print("info", `${player.name} entró en ${MODE_NAMES[cheating.mode]}`);
  }

  #leave(player: Player) {
    this.#update(player, { status: "offline", since: this.#now });
    this.#print("leave", `${player.name} left the game`, player.name);
    this.#record("leave", { player: player.name });
    const cheating = this.#cheating.get(player.name);
    if (cheating) cheating.playedMs += this.#now - cheating.since;
    this.#noteWork(player.name);
  }

  #update(player: Player, changes: Partial<Player>) {
    Object.assign(player, changes);
    this.#emitPlayers();
  }

  #emitPlayers() {
    this.#emit({ type: "players", players: this.#playerList() });
    this.#emit({ type: "status", status: this.#status() });
  }

  #emitWhitelist() {
    this.#emit({ type: "whitelist", whitelist: this.#whitelistCopy() });
  }

  /** Si alguien desconectado puede entrar: su IP no está baneada y, si la lista blanca está prendida, figura en ella. */
  #mayEnter(player: Player) {
    return !this.#ipBanned(player) && (!this.#whitelist.enabled || this.#whitelisted(player.name) !== undefined);
  }

  /** Si entraría desde una IP baneada, con el motivo que sea. Es la IP que se conoce. */
  #ipBanned(player: Player) {
    const address = this.#addresses.get(player.name);
    return address !== undefined && this.#bannedIps.has(address);
  }

  /** Como con el server verdadero, la consola nunca muestra una IP. */
  #print(kind: ConsoleLineKind, text: string, player?: string) {
    const line: ConsoleLine = { id: this.#nextLineId++, at: this.#now, kind, text: hideAddresses(text), ...(player && { player }) };
    this.#console = addConsoleLine(this.#console, line);
    this.#emit({ type: "console", line });
  }

  #record(kind: ActivityKind, who: Omit<ActivityItem, "id" | "at" | "kind"> = {}) {
    const latest: ActivityItem = { id: nextId(this.#activity.at(-1)!.id, this.#now), at: this.#now, kind, ...who };
    this.#activity = [...this.#activity.filter(({ at }) => at >= this.#now - RANGE_LENGTH["30d"]), latest];
    this.#emit({ type: "activity", item: latest });
  }

  /** Con gente jugando avisa y espera; si no hay nadie, apaga en el momento. */
  #requestShutdown(restart: boolean, from?: TypedCommand) {
    this.#rejectDuringNotice();
    if (this.#problem !== "stop_stuck") this.#requireRunning();
    if (from) this.#print("command", from.command);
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

/** Un comando para echar o banear, con el motivo al final si hay. */
const withReason = (command: string, reason: string | undefined) => (reason ? `${command} ${reason}` : command);

/** Qué pasó si se pide banear a alguien que ya está baneado. `couldAddIp`: se pidió también la IP, se conoce y no está baneada. */
function alreadyBanned(name: string, { ipBan, couldAddIp }: { ipBan: IpBan; couldAddIp: boolean }) {
  if (ipBan === "own") return `${name} ya estaba baneado, también por IP. No se cambió nada.`;
  if (ipBan === "other") return `${name} ya estaba baneado, y su IP también, por otro ban. No se cambió nada.`;
  const unchanged = `${name} ya estaba baneado, solo por el nombre. No se cambió nada`;
  return couldAddIp ? `${unchanged}: para banear también su IP, sacale el ban y volvé a banearlo.` : `${unchanged}.`;
}
