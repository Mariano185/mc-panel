import { join } from "node:path";
import type { OpenFile } from "./open-file.ts";
import { readText } from "./watched-file.ts";

/** Cómo hablarle al server por RCON. La clave no sale del agente: no se registra ni viaja al panel. */
export interface RconSettings {
  host: string;
  port: number;
  password: string;
}

/**
 * Lee `server.properties` cada vez, para enterarse si cambió. null si RCON está apagado, le falta la clave o el puerto,
 * o el archivo no está. Minecraft escribe siempre las dos.
 */
export async function readRconSettings(dir: string, openFile?: OpenFile): Promise<RconSettings | null> {
  const text = await readText(join(dir, "server.properties"), openFile).catch(() => null);
  if (text === null) return null;
  const properties = parseJavaProperties(text);
  const port = Number(properties.get("rcon.port") ?? "");
  const password = properties.get("rcon.password") ?? "";
  if (properties.get("enable-rcon") !== "true" || password === "" || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  // RCON escucha en la dirección del server, o en todas si no tiene una.
  return { host: properties.get("server-ip") || "127.0.0.1", port, password };
}

/** Lo que `server.properties` dice de los jugadores. */
export interface PlayerSettings {
  /** La carpeta del mundo, donde se guardan sus datos. */
  world: string;
  /** null si no se sabe. */
  whitelistEnabled: boolean | null;
}

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = { world: "world", whitelistEnabled: null };

/** Minecraft escribe siempre si la lista blanca está prendida: si no lo dice, el archivo está a medio escribir. */
export function parsePlayerSettings(text: string): PlayerSettings {
  const properties = parseJavaProperties(text);
  const enabled = properties.get("white-list")?.toLowerCase();
  if (enabled !== "true" && enabled !== "false") throw new Error("No dice si la lista blanca está prendida.");
  return { world: properties.get("level-name") || DEFAULT_PLAYER_SETTINGS.world, whitelistEnabled: enabled === "true" };
}

/** El formato de propiedades de Java: `clave=valor`, comentarios con `#` o `!`, y barras para escapar. */
export function parseJavaProperties(text: string): Map<string, string> {
  const properties = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trimStart();
    if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("!")) continue;
    const separator = /(?<!\\)(?:\\\\)*[=:]/.exec(trimmed);
    const end = separator ? separator.index + separator[0].length - 1 : trimmed.length;
    properties.set(unescape(trimmed.slice(0, end).trim()), unescape(trimmed.slice(end + 1).trimStart()));
  }
  return properties;
}

const ESCAPES: Record<string, string> = { t: "\t", n: "\n", r: "\r", f: "\f" };

function unescape(text: string): string {
  return text.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, code: string) =>
    code.length === 5 ? String.fromCharCode(parseInt(code.slice(1), 16)) : (ESCAPES[code] ?? code),
  );
}
