import { createHmac, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { APIContext } from "astro";
import { accountsDb } from "./accounts-db.ts";
import { KNOWN_COOKIE, readCookie, setCookie } from "./cookies.ts";

const YEAR_SECONDS = 365 * 24 * 60 * 60;

interface Row {
  id: number;
  password_hash: string;
}

/** Se firma con el hash de la contraseña, que solo está en la base: al cambiarla, la cookie deja de valer. */
const sign = ({ id, password_hash }: Row) => createHmac("sha256", password_hash).update(`known-browser:${id}`).digest();

/**
 * Deja anotado en el navegador que ahí se entró con esa cuenta. No da acceso a nada: es para que quien prueba
 * contraseñas desde afuera no deje sin entrar al dueño.
 */
export function rememberBrowser(context: Pick<APIContext, "cookies" | "url">, accountId: number) {
  const row = accountsDb().prepare("SELECT id, password_hash FROM accounts WHERE id = ?").get(accountId) as unknown as Row;
  setCookie(context, KNOWN_COOKIE, `${row.id}.${sign(row).toString("base64url")}`, YEAR_SECONDS);
}

/** Si en este navegador ya se entró con esa cuenta, y su contraseña no cambió desde entonces. */
export function isKnownBrowser(db: DatabaseSync, { cookies }: Pick<APIContext, "cookies">, name: string): boolean {
  const [id, signature = ""] = (readCookie(cookies, KNOWN_COOKIE) ?? "").split(".");
  const row = db.prepare("SELECT id, password_hash FROM accounts WHERE id = ? AND name = ?").get(Number(id) || 0, name) as unknown as Row | undefined;
  if (!row) return false;
  const [given, right] = [Buffer.from(signature, "base64url"), sign(row)];
  return given.length === right.length && timingSafeEqual(given, right);
}
