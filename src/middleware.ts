import { defineMiddleware, sequence } from "astro:middleware";
import { accountsDb } from "./lib/accounts-db.ts";
import { readCookie, SESSION_COOKIE } from "./lib/cookies.ts";
import { findServer } from "./lib/servers.ts";
import { canOpen } from "./lib/permissions.ts";
import { Quota, TOO_MANY } from "./lib/quota.ts";
import { publicOrigin } from "./lib/public-url.ts";
import { findSession, markSeen } from "./lib/session.ts";
import { visitorIp } from "./lib/visitor.ts";

/** Lo que se puede abrir sin haber entrado. */
const PUBLIC = ["/login", "/login/codigo", "/invitacion/[secret]", "/clave/[secret]"];

/** Lo que es solo del admin. */
const ADMIN_ONLY = ["/cuentas"];

/** Lo que el admin puede abrir antes de activar el código. */
const WITHOUT_CODE = [...PUBLIC, "/cuenta", "/logout"];

/** La política de contenido la pone Astro, porque depende de cada página: está en astro.config.mjs. */
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  // Con `no-referrer`, los formularios llegarían sin origen y el control de abajo los rechazaría.
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

const secureHeaders = defineMiddleware(async (_context, next) => {
  const response = await next();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  // Solo si se entra por HTTPS. Vale un año, y solo para ese nombre.
  if (publicOrigin()) response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
});

/** Pedidos a la vez de cada cuenta. El agente contesta de a uno: sin un tope, una sola cuenta dejaría esperando a todas. */
const requests = new Quota(10);

/** Todo lo demás pide sesión. Los archivos estáticos se sirven antes de llegar acá. */
const guard = defineMiddleware(async (context, next) => {
  const { request, cookies, locals, params, routePattern, url } = context;
  locals.visitorIp = visitorIp(context.clientAddress, request.headers.get("x-forwarded-for"));
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !isSameOrigin(request)) {
    const ours = publicOrigin();
    return new Response(ours ? `Abrí el panel desde ${ours}.` : "El pedido viene de otro sitio.", { status: 403 });
  }

  // Recién con el pedido entero se mira quién es y qué puede: si no, alcanzaba con dejarlo a medio mandar para usar un permiso que ya le sacaron.
  try {
    if (request.body) await request.clone().arrayBuffer();
  } catch {
    // Astro corta la lectura en el tope que dice astro.config.mjs.
    return new Response("El pedido es demasiado grande.", { status: 413 });
  }

  locals.session = findSession(accountsDb(), readCookie(cookies, SESSION_COOKIE));
  if (!locals.session && !PUBLIC.includes(routePattern)) {
    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "Tenés que entrar con tu cuenta." }, { status: 401 });
    }
    return context.redirect("/login", 303);
  }

  if (locals.session) markSeen(accountsDb(), locals.session);

  // El admin puede tocar todo: sin el código activado, lo único que puede hacer es activarlo.
  if (locals.session?.account.isAdmin && !locals.session.account.hasCode && !WITHOUT_CODE.includes(routePattern)) {
    if (url.pathname.startsWith("/api/")) return Response.json({ error: "Primero activá el código en Mi cuenta." }, { status: 403 });
    return context.redirect("/cuenta", 303);
  }

  // A quien no puede entrar a algo se le contesta lo mismo que si no existiera.
  locals.server = locals.session && params.server ? findServer(accountsDb(), locals.session.account, params.server) : null;
  if (locals.server && !canOpen(locals.server, routePattern)) locals.server = null;
  if ((params.server && !locals.server) || (ADMIN_ONLY.includes(routePattern) && !locals.session?.account.isAdmin)) {
    if (url.pathname.startsWith("/api/")) return Response.json({ error: "Acá no hay nada." }, { status: 404 });
    return context.rewrite("/404");
  }

  const release = locals.session ? requests.take(locals.session.account.id) : () => {};
  if (!release) {
    return url.pathname.startsWith("/api/") ? Response.json({ error: TOO_MANY }, { status: 429 }) : new Response(TOO_MANY, { status: 429 });
  }
  try {
    const response = await next();
    // Que al salir no quede una copia de la pantalla en el navegador.
    response.headers.set("Cache-Control", "no-store");
    return response;
  } finally {
    release();
  }
});

export const onRequest = sequence(secureHeaders, guard);

/**
 * Si hay una dirección de afuera, vale solo esa. Si no, compara con el nombre que usó el navegador para abrir el panel. El control que trae Astro
 * compara con `localhost`, así que rechazaría al dueño cuando entra desde otro equipo de la red.
 */
function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin") ?? "";
  const ours = publicOrigin();
  if (ours) return origin === ours;
  return URL.canParse(origin) && new URL(origin).host === request.headers.get("host");
}
