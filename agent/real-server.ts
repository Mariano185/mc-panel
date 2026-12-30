import { isIPv6 } from "node:net";
import { ActionError } from "./action-error.ts";
import { activityPage, delivered, latestActivity } from "./activity-page.ts";
import type { CheatFiles } from "./cheat-files.ts";
import type { CheatNote } from "./cheat-notes.ts";
import { cheatPage } from "./cheat-page.ts";
import type { GameStatus } from "./game-status.ts";
import { History, WITHOUT_HISTORY } from "./history.ts";
import { inTurn } from "./in-turn.ts";
import { ipBanOf } from "./ip-bans.ts";
import type { LogRead } from "./log-file.ts";
import type {
  ActivityItem, ActivityKind, ActivityPage, ActivityQuery, Cheat, CheatPage, CheatQuery, ConsoleLine, HistoryRange, IpProblem, MetricsSample, NotedCheat, NotedProblem, PanelAction, Player, PluginState, ReadableServer, ReadOnlyServer, ServerEvent,
  ServerState, ServerStatus, Shutdown, UsageHistory, Whitelist,
} from "./minecraft-server.ts";
import { playersIn } from "./pages.ts";
import { nameKey, sameName } from "./params.ts";
import { neverPlayed, type Target } from "./player-commands.ts";
import { NO_RECORDS, NO_STATS, type PlayerRecords } from "./player-files.ts";
import { Rcon } from "./rcon.ts";
import { RANGE_LENGTH } from "./ranges.ts";
import { addActivity, addLatest, addSample, LATEST_ITEMS, nextId, RECENT_MS } from "./recent.ts";
import type { RconSettings } from "./server-properties.ts";
import { ServerLog } from "./server-log.ts";
import type { Service } from "./service.ts";
import { parseTps } from "./tps.ts";
import type { Usage } from "./usage.ts";
import { addToMinute, summarizeUsage } from "./usage-history.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Lo que se espera a que el juego conteste por primera vez. */
const START_LIMIT = 5 * MINUTE;
/** Un rato sin contestar es normal, por ejemplo mientras guarda el mundo. */
const SILENCE_LIMIT = 30 * SECOND;
/** Al vencer el tiempo del servicio el sistema lo corta a la fuerza: esto es lo que se espera para verlo. */
const STOP_MARGIN = 5 * SECOND;
/** Si hace más que esto que no se puede mirar, lo último que se vio ya no sirve. */
const STALE_AFTER = 30 * SECOND;
/** Lo que se espera una respuesta de RCON. */
const RCON_TIMEOUT = 5 * SECOND;
/** Después de una falla se vuelve a probar al minuto, después a los 2, a los 4… hasta un intento cada 15 minutos. */
const RCON_RETRY_FIRST = MINUTE;
const RCON_RETRY_MAX = 15 * MINUTE;
const MB = 1024 * 1024;
/** El juego se mira cada tanto, y rehace lo que contesta cada 5 segundos; el registro, al instante. Un rato pueden no coincidir en cuántos hay. */
const MISMATCH_LIMIT = 10 * SECOND;
/** Lo que se espera a que el plugin anote que arrancó, desde que el juego contesta. */
const PLUGIN_MARGIN = 10 * SECOND;

export interface Sources {
  /** Cómo está, según quien lo prende. */
  service: () => Promise<Service>;
  /** El problema que se muestra si hace rato que eso no contesta. Sin esto, pedir el estado falla. */
  silentAs?: "docker_silent";
  askGame: () => Promise<GameStatus | null>;
  /** El registro del server. Sin él, la consola queda vacía. */
  log?: { read: () => Promise<LogRead> };
  /** Lo que los archivos del server dicen de los jugadores. Sin esto, solo se conoce a los que aparecen en el registro. */
  playerFiles?: { read: (now: number) => Promise<PlayerRecords> };
  /** Lo que anota el plugin. */
  cheatFiles?: Pick<CheatFiles, "read">;
  /** Cómo hablarle por RCON, o null si no se puede. Sin esto, el TPS queda sin datos. */
  rconSettings?: () => Promise<RconSettings | null>;
  rconTimeoutMs?: number;
  /** Lo que gasta, según lo que diga `Service.usageOf`. Sin esto no hay muestras de uso. */
  usage?: (usageOf: string) => Promise<Usage>;
  /** Si una IP es la que comparten todos los que juegan, y no la de alguien. */
  isShared?: (address: string) => boolean;
  /** Cuántos procesadores tiene la máquina: el uso se muestra sobre el total. */
  cpus?: number;
  /** Dónde se guarda el historial de uso y la bitácora. Sin él, solo queda lo de la última hora mientras corre. */
  history?: History | null;
  /** Para avisar lo que sale mal sin dejar de andar, como una base del historial que no se puede usar. */
  warn?: (message: string) => void;
  now?: () => number;
}

interface Situation {
  state: ServerState;
  since: number;
  problem: NotedProblem | null;
}

/** Lo que se sabe de un server de verdad. Solo lo mira: acá no hay nada que lo pueda cambiar. */
export abstract class WatchedServer implements ReadableServer {
  abstract readonly readOnly: boolean;
  /** Si está por apagarse. Cuando cambia hay que avisarlo con `tellStatus`. */
  protected shutdown: Shutdown | null = null;
  readonly #sources: Sources;
  readonly #now: () => number;
  readonly #listeners = new Set<(event: ServerEvent) => void>();
  #lookedAt = 0;
  /** Lo que se lee va de a una vez: si no, una lectura que se atrasó pisaría a otra más nueva. */
  readonly #looking = inTurn();
  readonly #readingLog = inTurn();
  readonly #readingPlayers = inTurn();
  /** null hasta que se mira por primera vez. */
  #situation: Situation | null = null;
  /** Si ya avisó que hace rato que no se sabe cómo está. */
  #toldSilence = false;
  #crashedAt: number | null = null;
  #stopLimitMs: number | null = null;
  /** Lo último que contestó el juego. */
  #game: GameStatus | null = null;
  /** La vez que está prendido ahora, desde que el juego contestó. `activeAt` la distingue de las otras. */
  #run: { activeAt: number | null; since: number; answeredAt: number } | null = null;
  /** Desde cuándo está intentando arrancar, contando todos los intentos. */
  #tryingSince: number | null = null;
  #activity: ActivityItem[] = [];
  #lastActivityId = 0;
  /** Lo último que se leyó de los archivos de los jugadores. */
  #records = NO_RECORDS;
  readonly #log = new ServerLog((line) => {
    this.#emit({ type: "console", line });
    // Lo que ya estaba en el registro cuando arrancó el agente no es novedad: si no, cada reinicio lo repetiría.
    if ((line.kind === "join" || line.kind === "leave") && line.player && line.at >= this.#startedAt - SECOND) this.#record(line.kind, line.at, { player: line.player });
  });
  /** Cuándo empezó a mirar el agente. */
  readonly #startedAt: number;
  /** Cuándo terminó la última vez que se apagó por un `stop` escrito en el juego: si después vuelve solo, no es una caída. */
  #endedAfterStop: number | null = null;
  #rcon: Rcon | null = null;
  /** El TPS de la última consulta, o null si salió mal. */
  #tps: number | null = null;
  /** Después de una falla se espera cada vez más para volver a probar, para no llenar el registro de intentos. */
  #rconFailures = 0;
  #rconRetryAt = 0;
  /** La vez que está prendido a la que corresponden los reintentos. */
  #rconRun: number | null = null;
  /** Lo último que se supo del servicio. */
  #service: Service | null = null;
  #lastUsage: { at: number; cpuUsec: number } | null = null;
  /** Las muestras de la última hora. */
  #samples: MetricsSample[] = [];
  /** Lo peor del minuto que está corriendo, que se guarda cuando termina. */
  #minute: MetricsSample | null = null;
  /** Dónde se guardan el historial de uso y la bitácora, si se pudo abrir. */
  #history: History | null;
  /** Dónde se copian las trampas. Si no se pudo abrir la base, en memoria: se leen de nuevo del archivo del plugin. */
  readonly #cheats: History;
  #latestCheats: Cheat[];
  #plugin: PluginState = "missing";
  #cheatsFailing = false;
  /** Los que quedaron en creativo la última vez que se los vio, estén conectados o no. */
  readonly #creative = new Set<string>();
  /** Si lo último que se intentó con la base salió mal: se avisa una sola vez. */
  #historyFailing = false;
  /** Los que nombró el juego desde que está prendido, y cuándo los vio el agente. Solo valen los que el registro no nombra. */
  #named = new Map<string, { name: string; since: number }>();
  /** Desde cuándo se conocen más (1) o menos (-1) conectados que los que cuenta el juego. */
  #mismatch: { sign: number; since: number } | null = null;
  /** Cuántos conectados no se sabe quiénes son. */
  #unnamed = 0;

  constructor(sources: Sources) {
    this.#sources = sources;
    this.#now = sources.now ?? Date.now;
    this.#startedAt = this.#now();
    this.#history = sources.history ?? null;
    // La bitácora del Inicio sigue ahí después de reiniciar el agente. Si no se puede leer, no se usa la base:
    // los números de la bitácora nueva empezarían de cero y pisarían los guardados.
    const stored = this.#withHistory((history) => history.activity().toArray().reverse().reduce<ActivityItem[]>(addActivity, []));
    if (!stored) this.#history = null;
    this.#cheats = this.#history ?? History.open(":memory:", this.#now);
    this.#latestCheats = [...this.#cheats.cheats().take(LATEST_ITEMS)].reverse();
    for (const cheat of [...this.#cheats.cheats()].reverse()) this.#followMode(cheat);
    this.#activity = stored ?? [];
    this.#lastActivityId = this.#activity.at(-1)?.id ?? 0;
  }

  /** Deja de seguir el server: guarda lo que va del minuto, para que un reinicio del agente no lo pierda. */
  close() {
    this.#storeMinute();
  }

  /** Lee lo nuevo del registro y avisa cada línea. Conviene llamarla seguido: una línea queda esperando hasta la vez siguiente, por si sigue abajo. */
  readLog() {
    return this.#readingLog(() => this.#readLog());
  }

  async #readLog() {
    if (!this.#sources.log) return;
    const { lines, writtenAt } = await this.#sources.log.read();
    // Sin líneas nuevas no puede cambiar nadie: así, leerlo seguido no cuesta más cuanta más gente haya jugado.
    if (lines.length === 0) this.#log.add(lines, writtenAt);
    else this.#updatePlayers(() => this.#log.add(lines, writtenAt));
  }

  /** Lee de los archivos del server quiénes jugaron, sus números, los bans y la lista blanca, y avisa si algo cambió. */
  readPlayers() {
    return this.#readingPlayers(() => this.#readPlayers());
  }

  async #readPlayers() {
    const records = await this.#sources.playerFiles?.read(this.#now());
    if (!records) return;
    const before = JSON.stringify(this.#records.whitelist);
    this.#updatePlayers(() => (this.#records = records));
    const { whitelist } = records;
    if (whitelist && JSON.stringify(whitelist) !== before) this.#emit({ type: "whitelist", whitelist });
  }

  /** Copia lo nuevo que anotó el plugin. */
  async readCheats() {
    try {
      await this.#sources.cheatFiles?.read((notes) => {
        const added = this.#cheats.addCheats(notes.map((note) => this.#withAccount(note)));
        this.#updatePlayers(() => added.forEach((cheat) => this.#followMode(cheat)));
        for (const cheat of added) {
          this.#latestCheats = addLatest(this.#latestCheats, cheat);
          this.#emit({ type: "cheat", item: cheat });
        }
      });
      this.#cheatsFailing = false;
    } catch (error) {
      this.#cheatsFailing = true;
      throw error;
    } finally {
      this.#checkPlugin();
    }
  }

  #withAccount(note: CheatNote): CheatNote {
    const by = this.accountOf(note);
    return by && note.cheat ? { ...note, cheat: { ...note.cheat, by } as NotedCheat } : note;
  }

  /** La cuenta del panel que hizo lo que anotó el plugin, si fue una. */
  protected accountOf(_: CheatNote): string | undefined {
    return undefined;
  }

  /** Mira si el plugin está anotando, y avisa si cambió. */
  #checkPlugin() {
    const before = this.#plugin;
    this.#updatePlayers(() => (this.#plugin = this.#judgePlugin()));
    if (this.#plugin !== before && this.#situation) this.#emit({ type: "status", status: this.#status() });
  }

  #followMode(cheat: Cheat) {
    if (cheat.kind !== "mode") return;
    if (cheat.mode === "creative") this.#creative.add(nameKey(cheat.player));
    else this.#creative.delete(nameKey(cheat.player));
  }

  #judgePlugin(): PluginState {
    if (this.#cheatsFailing) return "failing";
    const startedAt = this.#cheats.pluginStartedAt();
    if (startedAt === null) return "missing";
    const { activeAt, since } = this.#run ?? { activeAt: null, since: 0 };
    // Anota que arrancó antes de que el juego conteste, pero escribirlo puede tardar un instante.
    if (activeAt !== null && startedAt < activeAt && this.#now() - since > PLUGIN_MARGIN) return "not_loaded";
    // Apagado, o recién prendido, vale lo de la última vez hasta que el plugin arranque.
    return this.#plugin === "not_loaded" && (activeAt === null || startedAt < activeAt) ? "not_loaded" : "recording";
  }

  /** Mira cómo está el server y avisa lo que haya cambiado. */
  look(): Promise<void> {
    return this.#looking(() => this.#look());
  }

  async #look() {
    const service = await this.#sources.service().catch((error) => {
      this.#noticeSilence();
      throw error;
    });
    const game = service.state === "active" ? await this.#sources.askGame() : null;
    this.#lookedAt = this.#now();
    this.#service = service;
    this.#updatePlayers(() => this.#update(service, game));
  }

  /**
   * Le pregunta el TPS al juego por RCON, si está prendido. Conviene una vez por minuto. Si falla, el TPS queda sin datos
   * y avisa por qué. Cada vez que el server arranca se empieza de cero con los reintentos.
   */
  async measureTps() {
    const run = this.#run?.since ?? null;
    if (run !== this.#rconRun) {
      this.#rconRun = run;
      this.#rconFailures = 0;
      this.#rconRetryAt = 0;
    }
    if (this.#situation?.state !== "running") {
      this.#tps = null;
      return;
    }
    if (this.#now() < this.#rconRetryAt) return;
    const settings = (await this.#sources.rconSettings?.()) ?? null;
    if (!settings || !this.#rcon?.sameAs(settings)) {
      this.#rcon?.close();
      this.#rcon = settings && new Rcon(settings, this.#sources.rconTimeoutMs ?? RCON_TIMEOUT);
    }
    try {
      this.#tps = this.#rcon ? parseTps(await this.#rcon.tps()) : null;
      this.#rconFailures = 0;
    } catch (error) {
      this.#tps = null;
      this.#rconRetryAt = this.#now() + Math.min(RCON_RETRY_MAX, RCON_RETRY_FIRST * 2 ** this.#rconFailures++);
      throw error;
    }
  }

  /** Avisa una vez que hace rato que no se sabe cómo está. */
  #noticeSilence() {
    if (this.#toldSilence || !this.#sources.silentAs || !this.#isStale()) return;
    this.#toldSilence = true;
    this.tellStatus();
  }

  /** Lo último que se supo de quien lo prende. */
  protected get service() {
    return this.#service;
  }

  protected tellStatus() {
    this.#emit({ type: "status", status: this.#status() });
  }

  #isStale() {
    return this.#now() - this.#lookedAt > STALE_AFTER;
  }

  async status() {
    if (this.#isStale() && !this.#sources.silentAs) throw new Error("Hace rato que no se puede consultar a systemd: no se sabe cómo está el server.");
    return this.#status();
  }

  async activity(commands?: boolean) {
    return latestActivity(this.#activity.toReversed(), commands);
  }

  /** Sin la base queda lo último, que está en memoria. */
  async activityPage(query: ActivityQuery): Promise<ActivityPage> {
    return this.#withHistory((history) => activityPage(history.activity(), query)) ?? activityPage(this.#activity.toReversed(), query);
  }

  async activityPlayers(commands?: boolean): Promise<string[]> {
    return this.#withHistory((history) => playersIn(delivered(history.activity(), commands))) ?? playersIn(delivered(this.#activity.toReversed(), commands));
  }

  async cheats(): Promise<Cheat[]> {
    return [...this.#latestCheats];
  }

  async cheatPage(query: CheatQuery): Promise<CheatPage> {
    return cheatPage(this.#cheats.cheats(), query);
  }

  async cheatPlayers(): Promise<string[]> {
    return playersIn(this.#cheats.cheats());
  }

  async consoleHistory(): Promise<ConsoleLine[]> {
    return this.#log.history();
  }

  async players(): Promise<Player[]> {
    return this.#players();
  }

  /** Lo que hay que saber de alguien que ya jugó para echarlo o banearlo. */
  protected target(name: string): Target {
    const player = this.#players().find((other) => other.name === name);
    if (!player) throw neverPlayed(name);
    const { status, since, ipProblem } = player;
    const { bans, bannedIps } = this.#records;
    return { name, online: status === "online", since, bannedAs: bans.map((ban) => ban.name).filter((other) => sameName(other, name)), address: this.#log.addressOf(name), ipProblem, bannedIps };
  }

  protected addressOf(name: string) {
    return this.#log.addressOf(name);
  }

  protected isShared(address: string) {
    return this.#sources.isShared?.(address) ?? false;
  }

  protected get bannedIps() {
    return this.#records.bannedIps;
  }

  /** Los minutos guardados y, después, las muestras de cada 2 segundos desde que arrancó. */
  async recentMetrics(): Promise<MetricsSample[]> {
    const stored = this.#withHistory((history) => [...history.minutes(this.#now() - RECENT_MS)]);
    if (!stored) return [...this.#samples];
    const firstLive = this.#samples[0]?.at ?? Infinity;
    return [...stored.filter(({ at, span = 0 }) => at + span <= firstLive), ...this.#samples];
  }

  /** Lo guardado del período. Sin la base falla: con lo de la última hora parecería que el historial recién empieza. */
  async metricsHistory(range: HistoryRange): Promise<UsageHistory> {
    const to = this.#now();
    const usage = this.#withHistory((history) => summarizeUsage(history.minutes(to - RANGE_LENGTH[range]), { range, to, since: history.since() }));
    if (!usage) throw new ActionError("invalid_state", "El agente no puede leer el historial guardado. En su registro dice por qué.");
    return usage;
  }

  async whitelist(): Promise<Whitelist | null> {
    return this.#records.whitelist;
  }

  /** Anota en la bitácora algo que se hizo desde el panel. */
  recordAction({ kind, ...details }: PanelAction) {
    this.#record(kind, this.#now(), details);
  }

  subscribe(listener: (event: ServerEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Hace un cambio y avisa si cambiaron los jugadores. */
  #updatePlayers(change: () => void) {
    const before = JSON.stringify(this.#players());
    change();
    this.#checkCount();
    const players = this.#players();
    if (JSON.stringify(players) !== before) this.#emit({ type: "players", players });
  }

  /**
   * Los que nombró el juego y el registro no: ya estaban jugando cuando empezó ese registro, que cambia todos los días.
   * Apenas el registro nombra a alguien, por ejemplo porque salió, manda el registro.
   */
  #namedByGame() {
    const logged = new Set(this.#log.players().map(({ name }) => nameKey(name)));
    return [...this.#named].filter(([key]) => !logged.has(key)).map(([, player]) => player);
  }

  /** Cuántos conectados hay según el registro. */
  #loggedOnline() {
    return this.#log.players().filter((player) => player.online).length;
  }

  /**
   * Compara los conectados que se conocen con los que cuenta el juego. Si durante un rato no coinciden, manda el juego:
   * si sobran, quedan los que nombra ahora y los que entraron último; si faltan, se dice cuántos no se sabe quiénes son.
   */
  #checkCount() {
    const now = this.#now();
    const logged = this.#loggedOnline();
    const extra = this.#run ? logged + this.#namedByGame().length - this.#game!.playersOnline : 0;
    if (extra === 0) this.#mismatch = null;
    else if (this.#mismatch?.sign !== Math.sign(extra)) this.#mismatch = { sign: Math.sign(extra), since: now };
    const lasts = this.#mismatch !== null && now - this.#mismatch.since >= MISMATCH_LIMIT;
    if (lasts && extra > 0) {
      const { playersOnline, names } = this.#game!;
      const current = new Set(names.map(nameKey));
      const kept = this.#namedByGame().filter(({ name }) => current.has(nameKey(name))).slice(0, Math.max(0, playersOnline - logged));
      this.#named = new Map(kept.map((player) => [nameKey(player.name), player]));
      this.#log.keepLatest(playersOnline, now);
    }
    const unnamed = lasts && extra < 0 ? -extra : 0;
    if (unnamed === this.#unnamed) return;
    this.#unnamed = unnamed;
    if (this.#situation!.state === "running") this.tellStatus();
  }

  /**
   * Los que jugaron alguna vez, según los archivos, y lo que el registro y el juego saben de los de ahora.
   * Si el server no está prendido no hay nadie conectado, diga lo que diga el registro: puede haberse caído sin despedirlos.
   */
  #players(): Player[] {
    const down = this.#run === null;
    const downSince = this.#situation?.since ?? this.#now();
    const players = new Map<string, Omit<Player, "ipKnown" | "ipBan">>();
    for (const { name, lastSeen, stats } of this.#records.played) players.set(nameKey(name), { name, status: "offline", since: lastSeen, ...stats });
    for (const { name, online, since } of this.#log.players()) {
      const player = players.get(nameKey(name));
      // Si alguien entró con el mismo nombre en otras mayúsculas y salió, el que sigue jugando sigue conectado.
      if (player?.status === "online" && !online) continue;
      players.set(nameKey(name), {
        ...NO_STATS,
        ...player,
        name,
        status: online && !down ? "online" : "offline",
        since: online && down ? Math.max(since, downSince) : since,
      });
    }
    for (const { name, since } of this.#namedByGame()) players.set(nameKey(name), { ...NO_STATS, ...players.get(nameKey(name)), name, status: "online", since });
    for (const { name, at } of this.#records.bans) {
      const player = players.get(nameKey(name));
      // Si todavía está jugando, está conectado: el ban se nota cuando sale.
      if (player?.status !== "online") players.set(nameKey(name), { ...NO_STATS, name, ...player, status: "banned", since: at });
    }
    // Sin el plugin no se sabe: puede haber vuelto sin que nadie lo anotara.
    const inCreative = ({ name, status }: Pick<Player, "name" | "status">) => this.#plugin === "recording" && status === "online" && this.#creative.has(nameKey(name));
    return [...players.values()].map((player) => {
      const address = this.#log.addressOf(player.name);
      const ipProblem = address && this.#ipProblem(address);
      return {
        ...player,
        ipKnown: address !== undefined,
        ...(ipProblem && { ipProblem }),
        ipBan: ipBanOf(player.name, address, this.#records.bannedIps),
        ...(inCreative(player) && { creative: true }),
      };
    });
  }

  #ipProblem(address: string): IpProblem | undefined {
    if (this.isShared(address)) return "shared";
    return isIPv6(address) ? "ipv6" : undefined;
  }

  #status(): ServerStatus {
    const { silentAs } = this.#sources;
    const { state, since, problem }: Pick<ServerStatus, "state" | "since" | "problem"> =
      silentAs && this.#isStale() ? { state: "problem", since: this.#lookedAt || this.#startedAt, problem: silentAs } : this.#situation!;
    return {
      state,
      now: this.#now(),
      since,
      problem,
      crashedAt: this.#crashedAt,
      shutdown: this.shutdown,
      version: this.#game?.version ?? null,
      playersOnline: state === "running" ? this.#game!.playersOnline : 0,
      unnamedOnline: state === "running" ? this.#unnamed : 0,
      maxPlayers: this.#game?.maxPlayers ?? 0,
      memoryLimitMb: null,
      stopLimitMs: this.#stopLimitMs,
      simulated: false,
      readOnly: this.readOnly,
      plugin: this.#plugin,
    };
  }

  #update(service: Service, game: GameStatus | null) {
    const before = this.#situation;
    const statusBefore = before && this.#status();
    const news: [ActivityKind, number][] = [];
    const now = this.#lookedAt;

    const systemStopping = service.state === "deactivating" && service.requested;
    // Si terminó solo, recién en la próxima mirada se sabe si vuelve: mientras tanto es como si no contestara.
    const active = service.state === "active" || (service.state === "deactivating" && !systemStopping);
    const sameRun = active && this.#run !== null && this.#run.activeAt === service.activeAt;
    // Un `stop` escrito en el juego: para systemd es igual que cortarse solo, pero el registro lo dice.
    const askedAt = this.#stopAsked();
    const stopping = systemStopping || (sameRun && askedAt !== null);

    // Prendido, o terminando de apagarse: si dejó de estar así, se cayó o se apagó.
    const wasOn = this.#run !== null || before?.state === "stopping" || before?.problem === "stop_stuck";
    let crashed = false;
    if (wasOn && !sameRun && !stopping) {
      crashed = askedAt === null && (service.state === "failed" ? !service.timedOut : service.state !== "inactive" && service.restarts > 0);
      if (askedAt !== null) this.#endedAfterStop = service.endedAt;
      if (crashed) news.push(["crashed", service.endedAt ?? now]);
      else if (service.state !== "failed") news.push(["stopped", service.offAt ?? now]);
    }
    // Si se rindió después de una caída, el aviso queda.
    const revivedAfterCrash = service.restarts > 0 && service.endedAt !== this.#endedAfterStop;
    if (stopping || service.state === "inactive" || (service.state === "failed" && service.timedOut)) this.#crashedAt = null;
    else if (revivedAfterCrash || crashed) this.#crashedAt = service.endedAt;
    else if (service.state !== "failed") this.#crashedAt = null;

    if (game) {
      this.#game = game;
      const since = sameRun ? this.#run!.since : before ? now : (service.activeAt ?? now);
      this.#run = { activeAt: service.activeAt, since, answeredAt: now };
      // Si el agente se reinició con el server prendido, ese arranque ya quedó anotado.
      const noted = this.#activity.findLast(({ kind }) => kind === "started");
      if (before && !sameRun && !(noted && service.activeAt !== null && noted.at >= service.activeAt)) news.push(["started", now]);
    } else if (!sameRun) this.#run = null;
    if (!sameRun) this.#named.clear();
    if (game && game.playersOnline > this.#loggedOnline()) {
      for (const name of game.names) if (!this.#named.has(nameKey(name))) this.#named.set(nameKey(name), { name, since: now });
    }

    this.#stopLimitMs = service.stopLimitMs;
    this.#situation = this.#judge(service, stopping ? { since: systemStopping ? service.endedAt : askedAt } : null, active);
    const { problem, since } = this.#situation;
    if (before && problem && problem !== before.problem) news.push([problem, since]);

    const status = this.#status();
    if (!statusBefore || this.#toldSilence || JSON.stringify(status) !== JSON.stringify({ ...statusBefore, now: status.now })) this.#emit({ type: "status", status });
    this.#toldSilence = false;
    for (const [kind, at] of news) this.#record(kind, at);
  }

  /**
   * Lee lo que gasta el servicio y, si está prendido, guarda una muestra. Conviene cada vez que se mira el servicio:
   * el procesador se calcula entre dos lecturas. Si no se puede leer, no hay muestra y avisa por qué.
   * Si el juego no contesta también se mide, sin TPS: es justo cuando más interesa saber cuánto gasta.
   */
  async measureUsage() {
    const running = this.#situation?.state === "running";
    const measured = running || this.#situation?.problem === "not_responding";
    const usageOf = measured ? this.#service?.usageOf : null;
    const before = this.#lastUsage;
    this.#lastUsage = null;
    if (!usageOf) this.#storeMinute();
    if (!usageOf || !this.#sources.usage) return;
    const usage = await this.#sources.usage(usageOf);
    const now = this.#now();
    this.#lastUsage = { at: now, cpuUsec: usage.cpuUsec };
    // Si volvió a prender desde la última lectura, el procesador se cuenta de cero.
    if (!before || now <= before.at || usage.cpuUsec < before.cpuUsec) return;
    const cpus = this.#sources.cpus ?? 1;
    const sample: MetricsSample = {
      at: now,
      tps: running ? this.#tps : null,
      memoryMb: Math.round(usage.memoryBytes / MB),
      cpuPercent: Math.round(((usage.cpuUsec - before.cpuUsec) / 1000 / (now - before.at) / cpus) * 1000) / 10,
      players: this.#game?.playersOnline ?? 0,
    };
    this.#samples = addSample(this.#samples, sample);
    this.#addToMinute(sample);
    this.#emit({ type: "metrics", sample });
  }

  /** Suma una muestra a la del minuto, que conserva los peores valores. Cuando empieza otro minuto, guarda el anterior. */
  #addToMinute(sample: MetricsSample) {
    const minute = addToMinute(this.#minute, sample);
    if (minute !== this.#minute) this.#storeMinute();
    this.#minute = minute;
  }

  /** Guarda el minuto que estaba juntando. Con el server apagado no hay minutos: queda un hueco, no ceros. */
  #storeMinute() {
    const minute = this.#minute;
    this.#minute = null;
    if (minute) this.#withHistory((history) => history.addMinute(minute));
  }

  /** Usa el historial, si hay. Si sale mal, avisa una vez y devuelve undefined: el agente sigue andando sin él. */
  #withHistory<T>(use: (history: History) => T): T | undefined {
    const history = this.#history;
    if (!history) return undefined;
    try {
      const result = use(history);
      this.#historyFailing = false;
      return result;
    } catch (error) {
      if (!this.#historyFailing) this.#sources.warn?.(`${(error as Error).message}. ${WITHOUT_HISTORY}`);
      this.#historyFailing = true;
      return undefined;
    }
  }

  /** Cuándo le pidieron `stop` desde el juego, si fue en la vez que está prendido ahora. */
  #stopAsked(): number | null {
    const at = this.#log.stopAskedAt;
    // El registro tiene la hora sin milisegundos.
    return at !== null && this.#run !== null && at >= this.#run.since - SECOND ? at : null;
  }

  /** El estado que corresponde a lo que se acaba de ver. `stopping` es desde cuándo se está apagando, si se sabe. */
  #judge(service: Service, stopping: { since: number | null } | null, active: boolean): Situation {
    const now = this.#lookedAt;
    const as = (state: ServerState, since: number | null, problem: NotedProblem | null = null): Situation => {
      const before = this.#situation;
      const same = before?.state === state && before.problem === problem;
      return { state, since: since ?? (same ? before.since : now), problem };
    };
    if (service.state === "inactive") return as("stopped", service.offAt);
    if (service.state === "failed") return as("problem", service.offAt, service.timedOut ? "stop_forced" : "start_failed");
    if (stopping) {
      const { since } = stopping;
      const late = since !== null && this.#stopLimitMs !== null ? since + this.#stopLimitMs : Infinity;
      return now > late + STOP_MARGIN ? as("problem", late, "stop_stuck") : as("stopping", since);
    }
    if (active && this.#run) {
      this.#tryingSince = null;
      const { since, answeredAt } = this.#run;
      return now - answeredAt > SILENCE_LIMIT ? as("problem", answeredAt, "not_responding") : as("running", since);
    }
    const firstTry = service.restarts > 0 ? this.#tryingSince : null;
    this.#tryingSince = firstTry ?? service.startedAt ?? now;
    const late = this.#tryingSince + START_LIMIT;
    if (now <= late) return as("starting", this.#tryingSince);
    // Prendido hace rato no es lo mismo que cortarse en cada intento.
    const staysUp = active && service.activeAt !== null && now - service.activeAt > START_LIMIT;
    return as("problem", late, staysUp ? "not_responding" : "start_failed");
  }

  /** Lo anota en la bitácora, y lo avisa. */
  #record(kind: ActivityKind, at: number, details: Omit<ActivityItem, "id" | "at" | "kind"> = {}) {
    this.#lastActivityId = nextId(this.#lastActivityId, this.#now());
    const item: ActivityItem = { id: this.#lastActivityId, at, kind, ...details };
    this.#activity = addActivity(this.#activity, item);
    this.#withHistory((history) => history.addActivity(item));
    this.#emit({ type: "activity", item });
  }

  #emit(event: ServerEvent) {
    for (const listener of this.#listeners) listener(event);
  }
}

/** Un server de verdad que solo se puede mirar. */
export class RealServer extends WatchedServer implements ReadOnlyServer {
  readonly readOnly = true;
}
