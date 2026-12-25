import { connect } from "node:net";
import { nameKey } from "./params.ts";
import { isSeenName } from "./server-log.ts";

/** Lo que cuenta el juego a cualquiera que tenga el server en su lista. */
export interface GameStatus {
  version: string;
  playersOnline: number;
  maxPlayers: number;
  /** Algunos de los conectados. El juego da unos pocos si hay muchos, y puede no dar ninguno. */
  names: string[];
}

const TIMEOUT_MS = 2000;
/** La respuesta trae el ícono del server. Aun con uno grande, ocupa mucho menos. */
const MAX_REPLY_BYTES = 256 * 1024;
const VERSION_LENGTH = 40;
/** Minecraft da 12. Un plugin puede mandar más. */
const MAX_NAMES = 100;

const HOST = "127.0.0.1";
const STATUS_PACKET = 0;

/**
 * Le pregunta al juego cómo está, con la misma consulta que hace Minecraft para su lista de servers.
 * No pide clave ni deja líneas en el registro. Devuelve null si no contesta a tiempo o contesta algo raro.
 */
export function askGame(port: number, timeoutMs = TIMEOUT_MS): Promise<GameStatus | null> {
  return new Promise((resolve) => {
    let received = Buffer.alloc(0);
    const socket = connect({ host: HOST, port });
    // El plazo es para la respuesta entera: si llega de a gotas, no se renueva.
    const timer = setTimeout(() => finish(null), timeoutMs);
    const finish = (status: GameStatus | null) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(status);
    };
    socket.on("connect", () => socket.write(statusRequest(port)));
    socket.on("data", (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      const status = readReply(received);
      if (status !== undefined) finish(status);
    });
    socket.on("error", () => finish(null));
    socket.on("close", () => finish(null));
  });
}

/** El saludo que pide el estado, y el pedido. Cada paquete lleva adelante su largo. */
function statusRequest(port: number): Buffer {
  const anyVersion = [0xff, 0xff, 0xff, 0xff, 0x0f];
  const nextIsStatus = 1;
  const handshake = [STATUS_PACKET, ...anyVersion, HOST.length, ...Buffer.from(HOST), port >> 8, port & 0xff, nextIsStatus];
  return Buffer.from([handshake.length, ...handshake, 1, STATUS_PACKET]);
}

/** undefined si todavía falta una parte, y null si no es una respuesta de Minecraft. */
function readReply(received: Buffer): GameStatus | null | undefined {
  try {
    const length = readVarInt(received, 0);
    if (!length) return undefined;
    if (length.value <= 0 || length.value > MAX_REPLY_BYTES) return null;
    const packet = received.subarray(length.end, length.end + length.value);
    if (packet.length < length.value) return undefined;
    const id = readVarInt(packet, 0);
    const size = id && readVarInt(packet, id.end);
    if (id?.value !== STATUS_PACKET || !size) return null;
    return checkStatus(JSON.parse(packet.toString("utf8", size.end, size.end + size.value)));
  } catch {
    return null;
  }
}

/** Un número de largo variable: 7 bits por byte, y el octavo avisa si sigue otro. undefined si no llegó entero. */
function readVarInt(bytes: Buffer, start: number): { value: number; end: number } | undefined {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const byte = bytes[start + i];
    if (byte === undefined) return undefined;
    value |= (byte & 0x7f) << (7 * i);
    if (byte < 0x80) return { value, end: start + i + 1 };
  }
  throw new Error("Un número no puede ocupar más de 5 bytes.");
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function checkStatus(reply: any): GameStatus | null {
  const { version, players } = reply;
  if (typeof version.name !== "string" || !isCount(players.online) || !isCount(players.max)) return null;
  return { version: plainText(version.name), playersOnline: players.online, maxPlayers: players.max, names: checkNames(players.sample, players.online) };
}

/**
 * Los nombres que pueden ser de un jugador, sin repetir. El que pidió no figurar viene como "Anonymous Player", con un espacio: queda afuera.
 * Si son más que los conectados, no son jugadores: un plugin puede poner ahí cualquier texto.
 */
function checkNames(sample: unknown, online: number): string[] {
  const seen = Array.isArray(sample) ? sample.map((entry) => entry?.name).filter(isSeenName) : [];
  const names = [...new Map(seen.map((name) => [nameKey(name), name])).values()];
  return names.length > online ? [] : names.slice(0, MAX_NAMES);
}

/** Sin los códigos de color ni los caracteres de control. */
const plainText = (text: string) => text.replace(/§./g, "").replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, VERSION_LENGTH);
