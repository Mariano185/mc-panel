import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

/** Lo que espera callado antes de cortar. Los de verdad suelen esperar un minuto o más. */
export const PROXY_IDLE_MS = 23_000;

/**
 * Un proxy en la misma máquina, como los que ponen el HTTPS: le dice al panel desde dónde se conectaron, sumándolo a lo que ya
 * decía el pedido. Corta lo que pasa mucho sin mandar nada.
 */
export async function startProxy(t: TestContext, target: string): Promise<string> {
  const proxy = createServer((incoming, outgoing) => {
    const forwarded = [incoming.headers["x-forwarded-for"], incoming.socket.remoteAddress].filter(Boolean).join(", ");
    const passed = request(target + incoming.url, { method: incoming.method, headers: { ...incoming.headers, "x-forwarded-for": forwarded, "x-forwarded-proto": "https" } }, (reply) => {
      outgoing.writeHead(reply.statusCode!, reply.headers);
      reply.setTimeout(PROXY_IDLE_MS, () => outgoing.destroy());
      reply.pipe(outgoing);
    });
    passed.on("error", () => outgoing.destroy());
    outgoing.on("close", () => passed.destroy());
    incoming.pipe(passed);
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    proxy.closeAllConnections();
    proxy.close();
  });
  return `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
}
