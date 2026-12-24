import { createServer, type AddressInfo, type Socket } from "node:net";
import type { TestContext } from "node:test";

/** Un número como lo escribe Minecraft: de a 7 bits, del más chico al más grande. */
function varInt(value: number): Buffer {
  const bytes = [];
  for (; value > 0x7f; value >>>= 7) bytes.push((value & 0x7f) | 0x80);
  return Buffer.from([...bytes, value]);
}

const withLength = (content: Buffer) => Buffer.concat([varInt(content.length), content]);

/** El paquete con el que Minecraft contesta la consulta de estado. */
export const statusPacket = (text: string) => withLength(Buffer.concat([varInt(0), withLength(Buffer.from(text))]));

/** Lo que contesta un Paper, con los datos inventados. */
export const statusText = ({ online = 2, max = 20, name = "Paper 26.4", sample = [{ name: "MateAmargo", id: "0" }] as unknown } = {}) =>
  JSON.stringify({ version: { protocol: 800, name }, description: "Un server de Minecraft", players: { max, online, sample }, favicon: `data:image/png;base64,${"A".repeat(9000)}` });

/** Lo que tiene que llegar: el saludo, que termina en 1 ("quiero el estado"), y el pedido vacío. */
function isStatusRequest(received: Buffer, port: number) {
  const host = Buffer.from("127.0.0.1");
  const portBytes = Buffer.from([port >> 8, port & 0xff]);
  const anyVersion = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x0f]);
  const handshake = withLength(Buffer.concat([varInt(0), anyVersion, withLength(host), portBytes, varInt(1)]));
  return received.equals(Buffer.concat([handshake, withLength(varInt(0))]));
}

/** Un juego de mentira, que habla el protocolo del verdadero. `answer` es lo que hace cuando le piden el estado. */
export async function startFakeGame(t: Pick<TestContext, "after">, answer: (socket: Socket) => void) {
  const sockets = new Set<Socket>();
  const game = { port: 0, answer, unexpected: [] as string[], close: async () => {} };
  const listener = createServer((socket) => {
    sockets.add(socket);
    let received = Buffer.alloc(0);
    let answered = false;
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.on("data", (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      if (answered) return void game.unexpected.push(chunk.toString("hex"));
      if (!isStatusRequest(received, game.port)) return;
      answered = true;
      game.answer(socket);
    });
  });
  const listen = (port: number) => new Promise<void>((resolve) => listener.listen(port, "127.0.0.1", resolve));
  await listen(0);
  game.port = (listener.address() as AddressInfo).port;
  game.close = () =>
    new Promise((resolve) => {
      listener.close(() => resolve());
      for (const socket of sockets) socket.destroy();
    });
  t.after(game.close);
  return Object.assign(game, { reopen: () => listen(game.port) });
}

export const answerWell = (options?: Parameters<typeof statusText>[0]) => (socket: Socket) => void socket.write(statusPacket(statusText(options)));
