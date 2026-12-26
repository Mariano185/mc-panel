import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";

export interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
  /** La cookie de sesión que dejó, lista para volver a mandarla. */
  cookie: string | undefined;
}

export type RequestOptions = { method?: string; headers?: Record<string, string>; body?: string; from?: string };

/** Un pedido como el del navegador, pero sin seguir redirecciones y pudiendo elegir la IP de origen. */
export function send(url: string, { method = "GET", headers = {}, body, from }: RequestOptions = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const request = url.startsWith("https:") ? httpsRequest : httpRequest;
    const outgoing = request(url, { method, headers, localAddress: from, rejectUnauthorized: false }, (response) => {
      let text = "";
      response.setEncoding("utf8").on("data", (chunk) => (text += chunk));
      response.on("end", () => {
        const cookie = response.headers["set-cookie"]?.[0]?.split(";")[0];
        resolve({ status: response.statusCode!, headers: response.headers, body: text, cookie });
      });
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

/** Manda un formulario desde el mismo sitio, como al apretar su botón. */
export function submit(url: string, fields: Record<string, string>, { headers, ...options }: RequestOptions = {}): Promise<Reply> {
  return send(url, {
    method: "POST",
    headers: { origin: new URL(url).origin, "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields).toString(),
    ...options,
  });
}
