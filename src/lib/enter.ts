import type { APIContext } from "astro";
import { accountsDb } from "./accounts-db.ts";
import { browserName } from "./browser-name.ts";
import { SESSION_COOKIE, setCookie } from "./cookies.ts";
import { rememberBrowser } from "./known-browser.ts";
import { closeSession, createSession, SESSION_SECONDS } from "./session.ts";

/** Deja a este navegador adentro con esa cuenta. Si estaba con otra, sale. */
export function enter({ cookies, locals, request, url }: Pick<APIContext, "cookies" | "locals" | "request" | "url">, accountId: number) {
  if (locals.session) closeSession(accountsDb(), locals.session);
  setCookie({ cookies, url }, SESSION_COOKIE, createSession(accountsDb(), accountId, browserName(request.headers.get("user-agent") ?? "")), SESSION_SECONDS);
  rememberBrowser({ cookies, url }, accountId);
}
