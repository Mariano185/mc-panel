import { mkdtemp, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { startAgent } from "../agent/agent.ts";
import type { AnyServer } from "../agent/minecraft-server.ts";

/** Un agente para un test. Se le habla por su socket, igual que el panel. */
export async function serve<S extends AnyServer>(t: TestContext, server: S, now?: () => number) {
  const dir = await mkdtemp(join(tmpdir(), "mc-panel-"));
  const socketPath = join(dir, "agent.sock");
  const agent = await startAgent({ server, socketPath, now });
  t.after(async () => {
    await agent.close();
    await rm(dir, { recursive: true, force: true });
  });
  return { server, socketPath };
}

/** Manda líneas crudas y devuelve la primera respuesta. */
export function raw(socketPath: string, text: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = connect(socketPath);
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(text));
    socket.on("data", (chunk) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end === -1) return;
      socket.destroy();
      resolve(JSON.parse(buffer.slice(0, end)));
    });
    socket.on("error", reject);
    socket.on("close", () => reject(new Error("El agente cortó sin contestar")));
    // Lo mismo que lo espera el panel: para prender, por ejemplo, antes le pregunta a Docker, que puede tardar.
    socket.setTimeout(5000, () => { socket.destroy(); reject(new Error(`El agente no contestó: ${text.slice(0, 200).trim()}`)); });
  });
}

/** Le pide algo al agente, como lo hace el panel: con la cuenta que lo pidió. */
export const ask = (socketPath: string, action: string, params: object = {}, account: unknown = "MateAmargo") =>
  raw(socketPath, JSON.stringify({ id: 1, action, params, account }) + "\n");

export const statusOf = async (socketPath: string) => (await ask(socketPath, "server.status")).data;
