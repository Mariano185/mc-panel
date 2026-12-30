import { lstat, unlink } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { ActionError } from "./action-error.ts";
import { actions, type ActionName } from "./actions.ts";
import type { AnyServer } from "./minecraft-server.ts";
import { Pace } from "./pace.ts";
import { accountName } from "./params.ts";

const MAX_REQUEST_LENGTH = 16 * 1024;
/** Los avisos que esperan a que los lean. La respuesta más grande, la de la consola llena, entra varias veces. */
const MAX_PENDING_OUTPUT = 8 * 1024 * 1024;
/** Solo el dueño y su grupo pueden leer y escribir el socket. */
const SOCKET_UMASK = 0o117;

export interface Agent {
  close(): Promise<void>;
}

/**
 * Atiende pedidos por un socket Unix. Cada línea es un JSON:
 * `{ id, action, params, account }` → `{ id, ok: true, data }` o `{ id, ok: false, error }`. `account` es la cuenta que lo pide:
 * hace falta solo para cambiar algo.
 * Con la acción `events.subscribe`, además van llegando líneas `{ event }`.
 */
export async function startAgent(options: { server: AnyServer; socketPath: string; now?: () => number }): Promise<Agent> {
  await removeStaleSocket(options.socketPath);
  const sockets = new Set<Socket>();
  const pace = new Pace(options.now);
  const listener = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    serve(socket, options.server, pace);
  });
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    const previous = process.umask(SOCKET_UMASK);
    listener.listen(options.socketPath, resolve);
    process.umask(previous);
  });
  return {
    close: () =>
      new Promise((resolve) => {
        listener.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
  };
}

function serve(socket: Socket, server: AnyServer, pace: Pace) {
  let buffer = "";
  let unsubscribe: (() => void) | undefined;
  const send = (message: object) => {
    if (!socket.writable) return;
    socket.write(JSON.stringify(message) + "\n");
  };
  const subscribe = () => {
    unsubscribe ??= server.subscribe((event) => {
      // Si del otro lado no leen, no juntamos avisos en memoria para siempre. Las respuestas no se cortan: son las que pidieron.
      if (socket.writableLength > MAX_PENDING_OUTPUT) socket.destroy();
      else send({ event });
    });
  };
  socket.on("close", () => unsubscribe?.());

  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    buffer += chunk;
    let end: number;
    while ((end = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      void answer(line, server, pace, subscribe).then(send);
    }
    if (buffer.length > MAX_REQUEST_LENGTH) {
      buffer = "";
      send(failure(null, new ActionError("invalid_request", "El pedido es demasiado largo.")));
      socket.end();
    }
  });
}

async function answer(line: string, server: AnyServer, pace: Pace, subscribe: () => void) {
  let id: number | null = null;
  try {
    if (line.length > MAX_REQUEST_LENGTH) {
      throw new ActionError("invalid_request", "El pedido es demasiado largo.");
    }
    const request = parse(line);
    id = request.id;
    if (request.action === "events.subscribe") {
      subscribe();
      return { id, ok: true, data: null };
    }
    if (!Object.hasOwn(actions, request.action)) {
      throw new ActionError("unknown_action", "Esa acción no existe.");
    }
    const { changes, handle } = actions[request.action as ActionName];
    if (changes && !server.readOnly) pace.spend(accountName(request.account));
    return { id, ok: true, data: (await handle(server, request.params, request.account)) ?? null };
  } catch (error) {
    return failure(id, error);
  }
}

function parse(line: string): { id: number; action: string; params: unknown; account: unknown } {
  let request: unknown;
  try {
    request = JSON.parse(line);
  } catch {
    request = null;
  }
  if (typeof request === "object" && request !== null) {
    const { id, action, params = {}, account } = request as Record<string, unknown>;
    if (typeof id === "number" && typeof action === "string") return { id, action, params, account };
  }
  throw new ActionError("invalid_request", "El pedido no tiene el formato esperado.");
}

function failure(id: number | null, error: unknown) {
  if (error instanceof ActionError) {
    return { id, ok: false, error: { code: error.code, message: error.message } };
  }
  console.error(error);
  return { id, ok: false, error: { code: "internal", message: "Algo falló en el agente." } };
}

/** Si el agente se cortó de golpe, su socket queda en el disco y no deja arrancar al siguiente. */
async function removeStaleSocket(path: string) {
  const file = await lstat(path).catch(() => null);
  if (!file) return;
  if (!file.isSocket()) throw new Error(`${path} existe y no es un socket.`);
  const inUse = await new Promise<boolean>((resolve) => {
    const socket = connect(path);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
  if (inUse) throw new Error(`Ya hay un agente usando ${path}.`);
  await unlink(path);
}
