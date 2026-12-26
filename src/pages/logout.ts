import type { APIRoute } from "astro";
import { accountsDb } from "../lib/accounts-db.ts";
import { deleteCookie, SESSION_COOKIE } from "../lib/cookies.ts";
import { closeSession } from "../lib/session.ts";

export const POST: APIRoute = ({ cookies, locals, redirect, url }) => {
  if (locals.session) closeSession(accountsDb(), locals.session);
  deleteCookie({ cookies, url }, SESSION_COOKIE);
  return redirect("/login", 303);
};
