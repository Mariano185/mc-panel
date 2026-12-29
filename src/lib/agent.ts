import { connect } from "node:net";
import type { ActionErrorCode } from "../../agent/action-error.ts";
import type { ActionName, ActionParams, ActionResult } from "../../agent/actions.ts";

const TIMEOUT_MS = 5000;

export const agentSocketPath = () => process.env.AGENT_SOCKET ?? "data/agent.sock";

export class AgentError extends Error {
  readonly code: ActionErrorCode | "unreachable" | "forbidden";

  constructor(code: AgentError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/** Le pide una acción al agente. Solo se usa del lado del servidor. Para cambiar algo hace falta la cuenta que lo pide: sale de su sesión. */
export function askAgent<A extends ActionName>(action: A, params: ActionParams<A>, account?: string): Promise<ActionResult<A>> {
  return new Promise((resolve, reject) => {
    const socket = connect(agentSocketPath());
    const unreachable = () => {
      socket.destroy();
      reject(new AgentError("unreachable", "El agente no responde. Fijate que esté corriendo."));
    };
    let buffer = "";
    socket.setEncoding("utf8");
    socket.setTimeout(TIMEOUT_MS, unreachable);
    socket.on("error", unreachable);
    socket.on("end", unreachable);
    socket.on("connect", () => socket.write(JSON.stringify({ id: 1, action, params, account }) + "\n"));
    socket.on("data", (chunk) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end === -1) return;
      socket.destroy();
      const reply = JSON.parse(buffer.slice(0, end));
      if (reply.ok) resolve(reply.data);
      else reject(new AgentError(reply.error.code, reply.error.message));
    });
  });
}
