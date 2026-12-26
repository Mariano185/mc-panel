import type { AstroCookies } from "astro";
import { publicOrigin } from "./public-url.ts";

interface Cookie {
  name: string;
  path: string;
}

/** Quién entró. Lleva el nombre del panel porque los puertos de una misma máquina comparten las cookies. */
export const SESSION_COOKIE: Cookie = { name: "mc-panel-session", path: "/" };
/** Quién puso bien la contraseña y le falta el código. */
export const PENDING_COOKIE: Cookie = { name: "mc-panel-code", path: "/login" };

/** En qué navegadores ya se entró. No da acceso a nada: ver known-browser.ts. */
export const KNOWN_COOKIE: Cookie = { name: "mc-panel-known", path: "/" };

/**
 * Con una dirección de afuera, el nombre le pide al navegador que la acepte solo por HTTPS. De paso deja de valer
 * la que haya quedado de antes, que viajaba sin cifrar.
 */
export const cookieName = ({ name, path }: Cookie) => (publicOrigin() ? `${path === "/" ? "__Host-" : "__Secure-"}${name}` : name);

/** Con un proxy, el HTTPS llega hasta él: el pedido que ve el panel es HTTP. */
const isSecure = (url: URL) => publicOrigin() !== null || url.protocol === "https:";

export const readCookie = (cookies: AstroCookies, cookie: Cookie) => cookies.get(cookieName(cookie))?.value;

/** "lax" reconoce a quien llega desde un enlace. Lo que cambia algo lo protege el control de origen de src/middleware.ts. */
export function setCookie({ cookies, url }: { cookies: AstroCookies; url: URL }, cookie: Cookie, value: string, maxAge: number) {
  cookies.set(cookieName(cookie), value, { path: cookie.path, httpOnly: true, sameSite: "lax", secure: isSecure(url), maxAge });
}

export function deleteCookie({ cookies, url }: { cookies: AstroCookies; url: URL }, cookie: Cookie) {
  cookies.delete(cookieName(cookie), { path: cookie.path, secure: isSecure(url) });
}
