import { createServer, type AddressInfo, type Socket } from "node:net";
import type { TestContext } from "node:test";

const AUTH = 3;
const AUTH_RESPONSE = 2;
const COMMAND = 2;
const RESPONSE = 0;

/** Un paquete de RCON: largo, número de pedido, tipo, texto y dos ceros. Todo en little endian. */
export function rconPacket(id: number, type: number, body: string): Buffer {
  const text = Buffer.from(body, "utf8");
  const packet = Buffer.alloc(14 + text.length);
  packet.writeInt32LE(10 + text.length, 0);
  packet.writeInt32LE(id, 4);
  packet.writeInt32LE(type, 8);
  text.copy(packet, 12);
  return packet;
}

/** Qué hace con cada comando: contestar, contestar en partes, tardar o cortar. */
export type Answer = (command: string, reply: (body: string) => void, socket: Socket) => void;

/** Un RCON de mentira, que habla el protocolo del verdadero. Anota cuántas veces se conectan y qué le piden. */
export async function startFakeRcon(t: Pick<TestContext, "after">, { password, answer }: { password: string; answer: Answer }) {
  const sockets = new Set<Socket>();
  const rcon = { port: 0, password, answer, connections: 0, commands: [] as string[], close: async () => {} };
  const listener = createServer((socket) => {
    rcon.connections++;
    sockets.add(socket);
    let received = Buffer.alloc(0);
    let authenticated = false;
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.on("data", (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      while (received.length >= 4 && received.length >= 4 + received.readInt32LE(0)) {
        const length = received.readInt32LE(0);
        const id = received.readInt32LE(4);
        const type = received.readInt32LE(8);
        const body = received.toString("utf8", 12, 4 + length - 2);
        received = received.subarray(4 + length);
        if (type === AUTH) {
          authenticated = body === rcon.password;
          socket.write(rconPacket(authenticated ? id : -1, AUTH_RESPONSE, ""));
        } else if (type === COMMAND && authenticated) {
          rcon.commands.push(body);
          rcon.answer(body, (text) => socket.write(rconPacket(id, RESPONSE, text)), socket);
        }
      }
    });
  });
  const listen = (port: number) => new Promise<void>((resolve) => listener.listen(port, "127.0.0.1", resolve));
  await listen(0);
  rcon.port = (listener.address() as AddressInfo).port;
  rcon.close = () =>
    new Promise((resolve) => {
      listener.close(() => resolve());
      for (const socket of sockets) socket.destroy();
    });
  t.after(rcon.close);
  return Object.assign(rcon, { reopen: () => listen(rcon.port) });
}

/** Lo que contesta Paper a `tps`, con sus códigos de color. */
export const tpsReply = (tps: string) => `§6TPS from last 1m, 5m, 15m: §a${tps}§r, §a20.0§r, §a20.0\n`;
