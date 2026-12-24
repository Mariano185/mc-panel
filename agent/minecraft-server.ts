/** Lo que el agente sabe hacer con un server de Minecraft, sea real o simulado. */
export interface MinecraftServer {
  status(): Promise<ServerStatus>;
  start(): Promise<void>;
  /**
   * Guarda el mundo y apaga. Si hay alguien jugando, antes avisa en el chat y espera
   * SHUTDOWN_NOTICE_SECONDS. La promesa termina enseguida: cómo sigue lo cuenta el estado.
   */
  stop(): Promise<void>;
  /** Igual que apagar, y después vuelve a prender. */
  restart(): Promise<void>;

  /** Las últimas líneas de la consola, de la más vieja a la más nueva. */
  consoleHistory(): Promise<ConsoleLine[]>;
  sendCommand(command: string): Promise<void>;

  /** Todos los que jugaron alguna vez, conectados o no. */
  players(): Promise<Player[]>;
  kick(name: string): Promise<void>;
  ban(name: string, options: { withIp: boolean }): Promise<void>;
  unban(name: string): Promise<void>;

  whitelist(): Promise<Whitelist>;
  setWhitelistEnabled(enabled: boolean): Promise<void>;
  addToWhitelist(name: string): Promise<void>;
  removeFromWhitelist(name: string): Promise<void>;

  /** Lo último que pasó, de lo más viejo a lo más nuevo. */
  activity(): Promise<ActivityItem[]>;

  /** Muestras de uso, de la más vieja a la más nueva. */
  metricsHistory(range: MetricsRange): Promise<MetricsSample[]>;

  /** Avisa lo que va pasando. Devuelve la función para dejar de escuchar. */
  subscribe(listener: (event: ServerEvent) => void): () => void;
}

/** Lo que tienen los que juegan para terminar lo que estén haciendo. No se cancela. */
export const SHUTDOWN_NOTICE_SECONDS = 10;

export type ServerState = "stopped" | "starting" | "running" | "stopping" | "problem";

/** No logró arrancar, o un apagado no termina. */
export type ServerProblem = "start_failed" | "stop_stuck";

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
  /** Cuándo se apaga, si ya avisó a los que juegan y está esperando. */
  shutdown: { at: number; restart: boolean } | null;
  version: string;
  playersOnline: number;
  maxPlayers: number;
  memoryLimitMb: number;
  /** true si los datos son inventados. */
  simulated: boolean;
}

export type ConsoleLineKind = "command" | "chat" | "join" | "leave" | "warning" | "info";

export interface ConsoleLine {
  id: number;
  at: number;
  kind: ConsoleLineKind;
  text: string;
  /** Quién habló, entró o salió. */
  player?: string;
}

export interface Player {
  name: string;
  status: "online" | "offline" | "banned";
  /** Cuándo entró, salió o fue baneado, en milisegundos. */
  since: number;
  ipBanned: boolean;
  playedMinutes: number;
  deaths: number;
  walkedMeters: number;
  mobKills: number;
}

export type ActivityKind = "join" | "leave" | "started" | "stopped" | "crashed" | ServerProblem;

/** Algo que pasó en el server. El chat no cuenta. */
export interface ActivityItem {
  id: number;
  at: number;
  kind: ActivityKind;
  /** Quién entró o salió. */
  player?: string;
}

export interface Whitelist {
  enabled: boolean;
  names: string[];
}

export const METRICS_RANGES = ["1h", "24h", "7d", "30d"] as const;
export type MetricsRange = (typeof METRICS_RANGES)[number];

export interface MetricsSample {
  at: number;
  /** Velocidad del juego: 20 es lo normal. */
  tps: number;
  memoryMb: number;
  cpuPercent: number;
  players: number;
}

export type ServerEvent =
  | { type: "status"; status: ServerStatus }
  | { type: "console"; line: ConsoleLine }
  | { type: "players"; players: Player[] }
  | { type: "activity"; item: ActivityItem }
  | { type: "metrics"; sample: MetricsSample };
