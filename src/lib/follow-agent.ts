import { connect, type Socket } from "node:net";
import type { ServerEvent } from "../../agent/minecraft-server.ts";
import { agentSocketPath } from "./agent.ts";
import type { LiveEvent, Snapshot } from "./live.ts";

const RETRY_MS = 1000;

const SNAPSHOT_REQUESTS: { [K in keyof Snapshot]: { action: string; params?: object } } = {
  status: { action: "server.status" },
  players: { action: "players.list" },
  console: { action: "console.history" },
  metrics: { action: "metrics.history", params: { range: "1h" } },
};
const SNAPSHOT_KEYS = Object.keys(SNAPSHOT_REQUESTS) as (keyof Snapshot)[];

/**
 * Sigue al agente por una conexión propia: primero manda la foto completa y después cada cambio.
 * Si el agente se corta, avisa y reintenta hasta que lo frenen. Devuelve la función para frenarlo.
 */
export function followAgent(send: (event: LiveEvent) => void): () => void {
  let socket: Socket;
  let retry: NodeJS.Timeout | undefined;
  let stopped = false;
  let down = false;

  const open = () => {
    socket = connect(agentSocketPath());
    readLines(socket, startWithSnapshot((event) => {
      down = false;
      send(event);
    }));
    socket.on("connect", () => {
      // Primero se suscribe y después pide la foto: así no queda un hueco entre las dos cosas.
      const requests = [{ action: "events.subscribe" }, ...SNAPSHOT_KEYS.map((key) => SNAPSHOT_REQUESTS[key])];
      socket.write(requests.map((request, id) => JSON.stringify({ id, ...request }) + "\n").join(""));
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      if (stopped) return;
      if (!down) send({ type: "agent_down" });
      down = true;
      retry = setTimeout(open, RETRY_MS);
    });
  };
  open();

  return () => {
    stopped = true;
    clearTimeout(retry);
    socket.destroy();
  };
}

/**
 * Junta las respuestas hasta tener la foto y guarda los avisos que llegan mientras tanto.
 * Cada cambio de estado o de jugadores se avisa completo, así que repetirlos en orden
 * después de la foto siempre termina en lo último. Lo que se va sumando se filtra.
 */
function startWithSnapshot(send: (event: LiveEvent) => void) {
  const snapshot: Partial<Snapshot> = {};
  let early: ServerEvent[] | null = [];

  return (message: { event?: ServerEvent; id?: number; ok?: boolean; data?: never }) => {
    if (message.event) {
      if (early) early.push(message.event);
      else send(message.event);
      return;
    }
    const key = SNAPSHOT_KEYS[message.id! - 1];
    if (!key || !message.ok) return;
    snapshot[key] = message.data;
    if (!early || !isComplete(snapshot)) return;
    send({ type: "snapshot", snapshot });
    for (const event of early) if (!isIncluded(snapshot, event)) send(event);
    early = null;
  };
}

const isComplete = (snapshot: Partial<Snapshot>): snapshot is Snapshot => SNAPSHOT_KEYS.every((key) => key in snapshot);

function isIncluded(snapshot: Snapshot, event: ServerEvent): boolean {
  if (event.type === "console") return event.line.id <= (snapshot.console.at(-1)?.id ?? 0);
  if (event.type === "metrics") return event.sample.at <= (snapshot.metrics.at(-1)?.at ?? 0);
  return false;
}

function readLines(socket: Socket, onMessage: (message: any) => void) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop()!;
    for (const line of lines) onMessage(JSON.parse(line));
  });
}
