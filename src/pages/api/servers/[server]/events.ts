import type { APIRoute } from "astro";
import { onAccessChange } from "../../../../lib/access.ts";
import { accountsDb } from "../../../../lib/accounts-db.ts";
import { followAgent } from "../../../../lib/follow-agent.ts";
import type { LiveEvent } from "../../../../lib/live.ts";
import { accessTo } from "../../../../lib/permissions.ts";
import { Quota, TOO_MANY } from "../../../../lib/quota.ts";
import { findServer } from "../../../../lib/servers.ts";
import { isOpen, markSeen } from "../../../../lib/session.ts";
import { visibleEvent } from "../../../../lib/visible.ts";

/** Un proxy suele cortar una conexión que pasa un minuto callada. */
const HEARTBEAT_MS = 20_000;
/** Lo que el navegador espera antes de volver a conectarse. */
const RECONNECT_MS = 1000;
/** setTimeout no acepta esperas más largas: son casi 25 días, y la sesión dura 30. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
/** Las pestañas que cada cuenta puede tener abiertas a la vez. La que sobra lo dice, y reintenta. */
const tabs = new Quota(20);

/** Los datos en vivo, por SSE. Cada pestaña tiene su propia conexión con el agente. */
export const GET: APIRoute = ({ locals, params, request }) => {
  const closeTab = tabs.take(locals.session!.account.id);
  if (!closeTab) return Response.json({ error: TOO_MANY }, { status: 429 });
  const encoder = new TextEncoder();
  let release = () => {};

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: LiveEvent) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      controller.enqueue(encoder.encode(`retry: ${RECONNECT_MS}\n\n`));
      const [session, server] = [locals.session!, locals.server!];
      send({ type: "access", access: accessTo(server) });
      const unfollow = followAgent(server, (event) => {
        const visible = visibleEvent(server, event);
        if (visible) send(visible);
      });
      // Al cortarse, el navegador vuelve a pedir los eventos: recibe un 401 si la sesión ya no sirve, y un 404 si lo sacaron del server.
      const cut = () => {
        release();
        controller.close();
      };
      const heartbeat = setInterval(() => {
        send({ type: "ping" });
        markSeen(accountsDb(), session);
      }, HEARTBEAT_MS);
      const expiry = setTimeout(cut, Math.min(session.expiresAt - Date.now(), MAX_TIMEOUT_MS));
      const forget = onAccessChange(() => {
        const latest = isOpen(accountsDb(), session) && findServer(accountsDb(), session.account, params.server!);
        if (!latest || accessTo(latest) !== accessTo(server)) cut();
      });
      release = () => {
        closeTab();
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
  // `X-Accel-Buffering` es para nginx: sin eso acumula los datos y los entrega todos juntos.
  return new Response(body, { headers: { "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" } });
};

/** Con esto el navegador se entera de por qué lo rechazaron. Si no estuviera, Astro usaría GET y abriría una conexión con el agente que nadie cierra. */
export const HEAD: APIRoute = ({ locals }) => new Response(null, { status: tabs.isFull(locals.session!.account.id) ? 429 : 405, headers: { Allow: "GET" } });
