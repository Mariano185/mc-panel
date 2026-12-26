import type { APIContext } from "astro";
import { accountsDb } from "./accounts-db.ts";
import { closeSession, createSession, SESSION_COOKIE, SESSION_SECONDS } from "./session.ts";

/** Deja a este navegador adentro con esa cuenta. Si estaba con otra, sale. */
export function enter({ cookies, locals, url }: Pick<APIContext, "cookies" | "locals" | "url">, accountId: number) {
  if (locals.session) closeSession(accountsDb(), locals.session);
  cookies.set(SESSION_COOKIE, createSession(accountsDb(), accountId), {
    // "lax" reconoce a quien llega desde un enlace. Lo que cambia algo lo protege el control de origen de src/middleware.ts.
    path: "/", httpOnly: true, sameSite: "lax", secure: url.protocol === "https:", maxAge: SESSION_SECONDS,
  });
}
