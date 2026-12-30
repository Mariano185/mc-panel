import type { Page } from "./pages.ts";

/** Lo que el agente puede mirar de un server de Minecraft, sea real o simulado. */
export interface ReadableServer {
  /** Si es true, el agente rechaza todo lo que cambie algo. */
  readonly readOnly: boolean;

  status(): Promise<ServerStatus>;

  /** Las últimas líneas de la consola, de la más vieja a la más nueva. */
  consoleHistory(): Promise<ConsoleLine[]>;

  /** Todos los que jugaron alguna vez, conectados o no, y los baneados, aunque nunca hayan jugado. */
  players(): Promise<Player[]>;

  /** null si no se puede saber, como cuando el agente no puede leer los archivos del server. */
  whitelist(): Promise<Whitelist | null>;

  /** Lo último que pasó, de lo más viejo a lo más nuevo. Los comandos vienen solo si se los pide, acá y en lo demás de la bitácora. */
  activity(commands?: boolean): Promise<ActivityItem[]>;

  /** Una página de la bitácora, para ir hacia atrás en lo que se guarda. */
  activityPage(query: ActivityQuery): Promise<ActivityPage>;

  /** Los que aparecen en la bitácora, por orden alfabético. */
  activityPlayers(commands?: boolean): Promise<string[]>;

  /** Las últimas trampas, de la más vieja a la más nueva. */
  cheats(): Promise<Cheat[]>;

  /** Una página del historial de tramposos, que no se borra nunca. */
  cheatPage(query: CheatQuery): Promise<CheatPage>;

  /** Los que aparecen en el historial de tramposos, por orden alfabético. */
  cheatPlayers(): Promise<string[]>;

  /** Las muestras de uso de la última hora, de la más vieja a la más nueva. */
  recentMetrics(): Promise<MetricsSample[]>;

  /** El historial de uso de un período. Falla si no se puede leer. */
  metricsHistory(range: HistoryRange): Promise<UsageHistory>;

  /** Avisa lo que va pasando. Devuelve la función para dejar de escuchar. */
  subscribe(listener: (event: ServerEvent) => void): () => void;
}

/** Un server que solo se puede mirar: no tiene cómo cambiar nada. */
export interface ReadOnlyServer extends ReadableServer {
  readonly readOnly: true;
}

/** Lo que falló de algo que se hizo a medias. */
export interface Outcome {
  problem?: string;
}

/** Un server que además se puede manejar. */
export interface MinecraftServer extends ReadableServer {
  start(): Promise<void>;
  /**
   * Guarda el mundo y apaga. Si hay alguien jugando, antes avisa en el chat y espera
   * SHUTDOWN_NOTICE_SECONDS. La promesa termina enseguida: cómo sigue lo cuenta el estado.
   */
  stop(from?: TypedCommand): Promise<void>;
  /** Igual que apagar, y después vuelve a prender. */
  restart(from?: TypedCommand): Promise<void>;

  /** `by` es la cuenta que lo pidió: si es una trampa, queda a su nombre. */
  sendCommand(command: string, by?: string): Promise<void>;

  /** Lo saca del server, con el motivo que ve en su pantalla. Puede volver a entrar. */
  kick(name: string, options?: { reason?: string }): Promise<void>;
  /**
   * Le impide volver a entrar, y si está conectado lo saca. Con `withIp`, también a su IP, si se conoce: si no, solo el nombre.
   * El motivo lo ve el jugador. Devuelve si quedó incluida la IP y, si se hizo solo una parte, qué problema hubo.
   */
  ban(name: string, options: { withIp: boolean; reason?: string }): Promise<{ withIp: boolean } & Outcome>;
  /** Le saca el ban al nombre y libera las IPs baneadas con su nombre. Un ban de su IP sin su nombre queda. */
  unban(name: string): Promise<Outcome>;

  /** Prenderla no echa a los que están jugando, aunque no figuren: recién al salir no pueden volver a entrar. */
  setWhitelistEnabled(enabled: boolean): Promise<void>;
  /** Cualquier nombre válido, aunque nunca haya entrado. */
  addToWhitelist(name: string): Promise<void>;
  removeFromWhitelist(name: string): Promise<void>;

  /** Anota en la bitácora algo que se hizo desde el panel. */
  recordAction(action: PanelAction): void;
}

export type AnyServer = MinecraftServer | ReadOnlyServer;

export interface Shutdown {
  at: number;
  restart: boolean;
  /** Si se les pudo avisar en el chat. Si no, se apaga igual. */
  announced: boolean;
}

/** Si se apaga o reinicia porque lo escribieron en la consola: lo escrito se muestra antes del aviso, como cualquier comando. */
export interface TypedCommand {
  command: string;
}

/** Lo que tienen los que juegan para terminar lo que estén haciendo. No se cancela. */
export const SHUTDOWN_NOTICE_SECONDS = 10;

export type ServerState = "stopped" | "starting" | "running" | "stopping" | "problem";

/** No logró arrancar, un apagado no termina, el sistema lo cortó a la fuerza, o está prendido y el juego no contesta. Queda en la bitácora. */
export type NotedProblem = "start_failed" | "stop_stuck" | "stop_forced" | "not_responding";

/** Si el que no contesta es Docker, no se sabe cómo está el server: no es algo que le haya pasado. */
export type ServerProblem = NotedProblem | "docker_silent";

export interface ServerStatus {
  state: ServerState;
  /** La hora del agente al dar este estado. Su reloj puede no coincidir con el del navegador. */
  now: number;
  /** Desde cuándo está en este estado, en milisegundos. */
  since: number;
  /** Qué pasó, solo cuando el estado es "problem". */
  problem: ServerProblem | null;
  /** Cuándo se cayó sin que nadie lo pidiera. Se borra al prenderlo, apagarlo o reiniciarlo a mano. */
  crashedAt: number | null;
  /** Cuándo se apaga, si está esperando para que terminen los que juegan. */
  shutdown: Shutdown | null;
  /** null hasta que el juego la informa. */
  version: string | null;
  playersOnline: number;
  /** Cuántos de los conectados no se sabe quiénes son: en la lista de jugadores pueden figurar como desconectados. */
  unnamedOnline: number;
  /** 0 hasta que el juego lo informa. */
  maxPlayers: number;
  /** null si no se sabe. */
  memoryLimitMb: number | null;
  /** Lo más que puede tardar en guardar y apagarse, antes de que el sistema lo corte. null si no hay un límite. */
  stopLimitMs: number | null;
  /** true si los datos son inventados. */
  simulated: boolean;
  /** true si el agente rechaza todo lo que cambie algo. */
  readOnly: boolean;
  plugin: PluginState;
}

/**
 * Si el plugin está anotando, nunca anotó nada en este server, el server arrancó sin él, o el agente no puede leer o guardar
 * lo que anota. Si no está anotando, que no haya trampas no quiere decir nada.
 */
export type PluginState = "recording" | "missing" | "not_loaded" | "failing";

/** Las de RCON son las de las consultas automáticas: se guardan aparte para que no tapen las demás. */
export type ConsoleLineKind = "command" | "chat" | "join" | "leave" | "warning" | "rcon" | "info";

export interface ConsoleLine {
  id: number;
  at: number;
  kind: ConsoleLineKind;
  text: string;
  /** Quién habló, entró o salió. */
  player?: string;
}

/** Por qué hay IPs que no se banean. */
export const IP_PROBLEMS = {
  shared: "El server ve a todos con la misma IP, la de Docker, y banearla los dejaría afuera",
  ipv6: "Su IP es IPv6, y Minecraft no deja banearla",
};
export type IpProblem = keyof typeof IP_PROBLEMS;

export interface Player {
  name: string;
  status: "online" | "offline" | "banned";
  /** Cuándo entró, salió o fue baneado, en milisegundos. */
  since: number;
  /** Si el agente sabe desde qué IP entró la última vez: sin ella, se lo puede banear solo por el nombre. La IP no sale del agente. */
  ipKnown: boolean;
  /** Por qué no se puede banear su IP, si hay un problema. */
  ipProblem?: IpProblem;
  /**
   * Si no puede entrar porque su IP está baneada: la que el agente sabe que usa, o una con su nombre en el motivo.
   * "own" si ese ban es suyo, con su nombre en el motivo, y se libera al sacarle el ban. "other" si es de otro ban,
   * como uno escrito a mano o el de alguien que entra desde la misma IP. La IP no sale del agente.
   */
  ipBan: IpBan;
  /** Los números de alguien conectado pueden venir atrasados: el server los guarda cada tanto. */
  playedMinutes: number;
  deaths: number;
  /** Lo que caminó, corrió, anduvo agachado, nadó y anduvo en bote. */
  walkedMeters: number;
  mobKills: number;
  /** Está jugando en creativo, según el plugin. */
  creative?: true;
}

export type IpBan = "own" | "other" | null;

export type ActivityKind = "join" | "leave" | "started" | "stopped" | "crashed" | NotedProblem | PanelAction["kind"];

/** Algo que se hizo desde el panel, y el server aceptó. */
export interface PanelAction {
  kind: "start" | "stop" | "restart" | "kick" | "ban" | "unban" | "whitelist_on" | "whitelist_off" | "whitelist_add" | "whitelist_remove" | "command";
  /** A quién. */
  player?: string;
  /** Si el ban incluyó su IP. Cuál es, no se dice. */
  withIp?: true;
  /** El comando que se mandó. Si podía llevar una contraseña (`secret`), solo cuál se usó. */
  command?: string;
  secret?: true;
  /** La cuenta que lo pidió, como la dice el panel: el agente no sabe de cuentas. */
  by: string;
}

/** Algo que pasó en el server. El chat no cuenta. */
export interface ActivityItem {
  id: number;
  at: number;
  kind: ActivityKind;
  /** Quién entró o salió, o a quién le hicieron algo desde el panel. */
  player?: string;
  /** La cuenta que lo hizo, si fue desde el panel. */
  by?: string;
  withIp?: true;
  command?: string;
  secret?: true;
}

/** De qué se puede filtrar la bitácora. */
export const ACTIVITY_FILTERS = ["players", "server", "panel", "commands"] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];

export interface ActivityQuery {
  /** Solo lo anterior al renglón con este número. Si falta, lo último. */
  before?: number;
  /** Solo lo de este jugador, o lo que hizo la cuenta con ese nombre. */
  player?: string;
  /** Solo las entradas y salidas, solo lo del server, solo lo que se hizo desde el panel o solo los comandos. Si falta, todo. */
  kind?: ActivityFilter;
  /** Si vienen también los comandos: son solo para quien ve la consola. Sin esto, nada dice que existen. */
  commands?: boolean;
}

export type ActivityPage = Page<ActivityItem>;

export type GameMode = "creative" | "spectator" | "survival" | "adventure";

/** Cuánto hay de cada ítem o bloque, por su nombre en el juego. */
export type Amounts = Record<string, number>;

export interface BlockWork {
  placed: Amounts;
  broken: Amounts;
}

/** Los comandos que dan cosas, dan efectos o dejan volar. Son los mismos que anota el plugin. */
export const CHEAT_COMMANDS = ["give", "item", "xp", "experience", "enchant", "effect", "fly", "god"] as const;
export type CheatCommand = (typeof CHEAT_COMMANDS)[number];

export interface UsedCommand {
  command: CheatCommand;
  /** Lo que escribió después. */
  args: string;
  /** Si iba adentro de `/execute`. */
  execute?: true;
}

/** Si fue desde la consola del server, que es también la del panel, o por RCON. */
export interface FromConsole {
  console: true;
  /** El comando entero. La primera versión del plugin no lo anotaba. */
  typed?: string;
  /** La cuenta que lo mandó, si fue desde el panel. */
  by?: string;
}

/** Qué hizo un jugador, o qué le hicieron desde la consola. */
export type CheatDetail =
  /** Se pasó a creativo o espectador, o entró al server estando ya así. */
  | ({ kind: "mode"; mode: GameMode; joined?: true } & Partial<FromConsole>)
  /** Dejó de estarlo, después de unos segundos. */
  | ({ kind: "mode"; mode: GameMode; from: GameMode; seconds: number } & Partial<FromConsole>)
  /** Sacó algo del menú del creativo. */
  | { kind: "take"; items: Amounts }
  /** Los bloques que puso y rompió en un rato en creativo, sin decir dónde. */
  | ({ kind: "blocks" } & BlockWork)
  /** Le dio op a otro, o se lo sacó. */
  | { kind: "op"; given: boolean; to: string }
  /** Recibió o perdió op. Si no fue desde la consola, no se sabe quién lo hizo. */
  | ({ kind: "op"; given: boolean } & Partial<FromConsole>)
  /** Usó un comando de trampa. */
  | ({ kind: "command" } & UsedCommand);

/** Un comando de trampa que no usó un jugador: salió de la consola. */
export type ConsoleCheat = { kind: "command"; player?: undefined } & UsedCommand & FromConsole & { typed: string };

/** Algo que da una ayuda que los demás no tienen, según el plugin. */
export type NotedCheat = ({ player: string } & CheatDetail) | ConsoleCheat;
export type Cheat = { id: number; at: number } & NotedCheat;

/** Lo que se puede elegir ver. El op y los comandos van juntos. */
export const CHEAT_FILTERS = ["mode", "take", "blocks", "commands"] as const;
export type CheatFilter = (typeof CHEAT_FILTERS)[number];

export interface CheatQuery {
  /** Solo lo anterior al renglón con este número. Si falta, lo último. */
  before?: number;
  /** Solo las de este jugador, o las que le hicieron. */
  player?: string;
  /** Solo las de este tipo. */
  kind?: CheatFilter;
}

export type CheatPage = Page<Cheat>;

/** Quiénes pueden entrar cuando está prendida. Es opcional: el panel nunca la prende solo. */
export interface Whitelist {
  enabled: boolean;
  /** En el orden en que los tiene el server. */
  names: string[];
}

export interface MetricsSample {
  at: number;
  /** Velocidad del juego: 20 es lo normal. null si no se pudo medir. */
  tps: number | null;
  memoryMb: number;
  cpuPercent: number;
  players: number;
  /** Si la muestra resume un tramo, cuánto dura, en milisegundos. Tiene los peores valores del tramo. */
  span?: number;
}

/** Los períodos del historial de uso. */
export const HISTORY_RANGES = ["24h", "7d", "30d"] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];

/** Lo que se mide en cada muestra. */
export const MEASURES = ["tps", "memoryMb", "cpuPercent", "players"] as const;
export type Measure = (typeof MEASURES)[number];

export interface UsageHistory {
  range: HistoryRange;
  from: number;
  /** El período termina ahora, según el reloj del agente. */
  to: number;
  /** Desde cuándo hay historial, aunque sea de antes del período. null si todavía no hay nada guardado. */
  since: number | null;
  /**
   * De lo más viejo a lo más nuevo. Cada uno resume un tramo: empieza en `at` y dura `span`. Si no termina justo donde
   * empieza el que sigue, en el medio no hay datos.
   */
  points: UsagePoint[];
  /** null si en el período no se midió nunca. */
  summary: Record<Measure, MeasureSummary | null>;
}

export interface UsagePoint extends Required<MetricsSample> {
  /** Las medidas que tienen huecos adentro del tramo. Solo pasa cuando son demasiados para separarlos: lo común es que cada hueco separe dos puntos. */
  holes?: readonly Measure[];
}

export interface MeasureSummary {
  /** De los minutos medidos: los huecos no cuentan. */
  average: number;
  /** El TPS más bajo, o lo más alto de lo demás, y en qué minuto fue. Si se repite, la última vez. */
  worst: { value: number; at: number };
}

export type ServerEvent =
  | { type: "status"; status: ServerStatus }
  | { type: "console"; line: ConsoleLine }
  | { type: "players"; players: Player[] }
  | { type: "activity"; item: ActivityItem }
  | { type: "cheat"; item: Cheat }
  | { type: "metrics"; sample: MetricsSample }
  | { type: "whitelist"; whitelist: Whitelist };
