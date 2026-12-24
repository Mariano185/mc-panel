import { connect, type Socket } from "node:net";
import type { ActionName } from "../../agent/actions.ts";
import type { ServerEvent } from "../../agent/minecraft-server.ts";
import { agentSocketPath } from "./agent.ts";
import type { LiveEvent, Snapshot } from "./live.ts";

const RETRY_MS = 1000;
/** Cada cuánto se le pregunta algo al agente para saber que sigue contestando. */
const CHECK_MS = 5000;

const SNAPSHOT_REQUESTS: { [K in keyof Snapshot]: { action: ActionName; params?: object } } = {
  status: { action: "server.status" },
  players: { action: "players.list" },
  console: { action: "console.history" },
  metrics: { action: "metrics.history", params: { range: "1h" } },
};
const SNAPSHOT_KEYS = Object.keys(SNAPSHOT_REQUESTS) as (keyof Snapshot)[];
const CHECK_ID = -1;

/** Un aviso, o la respuesta a un pedido. */
interface AgentMessage {
  event?: ServerEvent;
  id?: number;
  ok?: boolean;
  data?: never;
}

/**
 * Sigue al agente por una conexión propia: primero manda la foto completa y después cada cambio.
 * Si el agente se corta, avisa y reintenta hasta que lo frenen. Devuelve la función para frenarlo.
 */
export function followAgent(send: (event: LiveEvent) => void): () => void {
  let socket: Socket;
  let retry: NodeJS.Timeout | undefined;
  let check: NodeJS.Timeout | undefined;
  let stopped = false;
  let down = false;

  const open = () => {
    let lastHeard = Date.now();
    socket = connect(agentSocketPath());
    const receive = startWithSnapshot((event) => {
      down = false;
      send(event);
    });
    readLines(socket, (message) => {
      lastHeard = Date.now();
      // Sin una parte de la foto no hay nada para mostrar: se corta y se empieza de nuevo.
      if (message.ok === false) socket.destroy();
      else receive(message);
    });
    check = setInterval(() => {
      if (Date.now() - lastHeard > 2 * CHECK_MS) socket.destroy();
      else socket.write(JSON.stringify({ id: CHECK_ID, action: "server.status" }) + "\n");
    }, CHECK_MS);
    socket.on("connect", () => {
      // Primero se suscribe y después pide la foto: así no queda un hueco entre las dos cosas.
      const requests = [{ action: "events.subscribe" }, ...SNAPSHOT_KEYS.map((key) => SNAPSHOT_REQUESTS[key])];
      socket.write(requests.map((request, id) => JSON.stringify({ id, ...request }) + "\n").join(""));
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      clearInterval(check);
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
    clearInterval(check);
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

  return (message: AgentMessage) => {
    if (message.event) {
      if (early) early.push(message.event);
      else send(message.event);
      return;
    }
    const key = SNAPSHOT_KEYS[message.id! - 1];
    if (!key) return;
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

function readLines(socket: Socket, onMessage: (message: AgentMessage) => void) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop()!;
    for (const line of lines) onMessage(JSON.parse(line));
  });
}
