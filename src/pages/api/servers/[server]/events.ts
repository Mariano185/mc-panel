import type { APIRoute } from "astro";
import { onAccessChange } from "../../../../lib/access.ts";
import { accountsDb } from "../../../../lib/accounts-db.ts";
import { followAgent } from "../../../../lib/follow-agent.ts";
import type { LiveEvent } from "../../../../lib/live.ts";
import { isOpen, markSeen } from "../../../../lib/session.ts";
import { visibleEvent } from "../../../../lib/visible.ts";

const HEARTBEAT_MS = 20_000;
/** Lo que el navegador espera antes de volver a conectarse. */
const RECONNECT_MS = 1000;
/** setTimeout no acepta esperas más largas: son casi 25 días, y la sesión dura 30. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** Los datos en vivo, por SSE. Cada pestaña tiene su propia conexión con el agente. */
export const GET: APIRoute = ({ locals, request }) => {
  const encoder = new TextEncoder();
  let release = () => {};

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: LiveEvent) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      controller.enqueue(encoder.encode(`retry: ${RECONNECT_MS}\n\n`));
      const server = locals.server!;
      const unfollow = followAgent((event) => {
        const visible = visibleEvent(server, event);
        if (visible) send(visible);
      });
      // Al cortarse, el navegador vuelve a pedir los eventos: si la sesión ya no sirve, recibe un 401.
      const cut = () => {
        release();
        controller.close();
      };
      const session = locals.session!;
      const heartbeat = setInterval(() => {
        send({ type: "ping" });
        markSeen(accountsDb(), session);
      }, HEARTBEAT_MS);
      const expiry = setTimeout(cut, Math.min(session.expiresAt - Date.now(), MAX_TIMEOUT_MS));
      const forget = onAccessChange(() => {
        if (!isOpen(accountsDb(), session)) cut();
      });
      release = () => {
        unfollow();
        clearInterval(heartbeat);
        clearTimeout(expiry);
        forget();
      };
    },
    cancel: () => release(),
  });
  // Si el navegador se fue antes de recibir la respuesta, nadie llega a leer el stream ni a cancelarlo.
  if (request.signal.aborted) release();
  else request.signal.addEventListener("abort", () => release());
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
};

/** Sin esto, Astro usaría GET y abriría una conexión con el agente que nadie cierra. */
export const HEAD: APIRoute = () => new Response(null, { status: 405, headers: { Allow: "GET" } });
