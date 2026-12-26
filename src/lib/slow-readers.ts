import { subscribe } from "node:diagnostics_channel";
import type { ServerResponse } from "node:http";

const CHECK_MS = 5000;
/** Lo que puede quedar esperando en una respuesta. La pantalla más pesada entra varias veces. */
const MAX_PENDING_BYTES = 8 * 1024 * 1024;

/**
 * Corta a quien pide algo y no lo lee. Astro escribe la respuesta sin fijarse si del otro lado la reciben: con los
 * datos en vivo, que no terminan nunca, se juntarían en memoria sin fin. Se llama una vez, antes de levantar el panel.
 */
export function cutSlowReaders() {
  const open = new Set<ServerResponse>();
  subscribe("http.server.request.start", (message) => {
    const { response } = message as { response: ServerResponse };
    open.add(response);
    response.once("close", () => open.delete(response));
  });
  setInterval(() => {
    for (const response of open) if (response.writableLength > MAX_PENDING_BYTES) response.destroy();
  }, CHECK_MS).unref();
}
