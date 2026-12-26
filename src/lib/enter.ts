import type { APIContext } from "astro";
import { accountsDb } from "./accounts-db.ts";
import { browserName } from "./browser-name.ts";
import { closeSession, createSession, SESSION_COOKIE, SESSION_SECONDS } from "./session.ts";

/** "lax" reconoce a quien llega desde un enlace. Lo que cambia algo lo protege el control de origen de src/middleware.ts. */
export const cookieOptions = (url: URL) => ({ path: "/", httpOnly: true, sameSite: "lax", secure: url.protocol === "https:" }) as const;

/** Deja a este navegador adentro con esa cuenta. Si estaba con otra, sale. */
export function enter({ cookies, locals, request, url }: Pick<APIContext, "cookies" | "locals" | "request" | "url">, accountId: number) {
  if (locals.session) closeSession(accountsDb(), locals.session);
  cookies.set(SESSION_COOKIE, createSession(accountsDb(), accountId, browserName(request.headers.get("user-agent") ?? "")), {
    ...cookieOptions(url), maxAge: SESSION_SECONDS,
  });
}
