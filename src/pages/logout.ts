import type { APIRoute } from "astro";
import { accountsDb } from "../lib/accounts-db.ts";
import { closeSession, SESSION_COOKIE } from "../lib/session.ts";

export const POST: APIRoute = ({ cookies, locals, redirect }) => {
  if (locals.session) closeSession(accountsDb(), locals.session);
  cookies.delete(SESSION_COOKIE, { path: "/" });
  return redirect("/login", 303);
};
