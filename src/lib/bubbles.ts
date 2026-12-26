import type { ConsoleLine } from "../../agent/minecraft-server.ts";

const BUBBLE_MS = 5000;

/** Si esa línea es chat que en este momento va en un globito. `now` es la hora del agente. */
export const inBubble = ({ kind, at }: ConsoleLine, now: number) => kind === "chat" && now - at < BUBBLE_MS;
