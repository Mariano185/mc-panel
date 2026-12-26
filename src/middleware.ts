import { defineMiddleware } from "astro:middleware";
import { configuredPasswordHash } from "./lib/password.ts";
import { SESSION_COOKIE, sessionExpiry } from "./lib/session.ts";

/** Lo que se puede abrir sin haber entrado. */
const PUBLIC = ["/login", "/invitacion/[secret]"];

/** Todo lo demás pide sesión. Los archivos estáticos se sirven antes de llegar acá. */
export const onRequest = defineMiddleware(async (context, next) => {
  const { request, cookies, locals, routePattern, url } = context;
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !isSameOrigin(request)) {
    return new Response("El pedido viene de otro sitio.", { status: 403 });
  }

  locals.sessionExpiresAt = sessionExpiry(cookies.get(SESSION_COOKIE)?.value, configuredPasswordHash(), Date.now());
  if (locals.sessionExpiresAt === null && !PUBLIC.includes(routePattern)) {
    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "Tenés que entrar con la contraseña." }, { status: 401 });
    }
    return context.redirect("/login", 303);
  }

  const response = await next();
  // Que al salir no quede una copia de la pantalla en el navegador.
  response.headers.set("Cache-Control", "no-store");
  return response;
});

/**
 * Compara con el nombre que usó el navegador para abrir el panel. El control que trae Astro
 * compara con `localhost`, así que rechazaría al dueño cuando entra desde otro equipo de la red.
 */
function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin") ?? "";
  return URL.canParse(origin) && new URL(origin).host === request.headers.get("host");
}
