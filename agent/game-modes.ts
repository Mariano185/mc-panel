import type { GameMode } from "./minecraft-server.ts";

/** Cómo los nombra también el plugin en el chat. */
export const MODE_NAMES: Record<GameMode, string> = { creative: "creativo", spectator: "espectador", survival: "supervivencia", adventure: "aventura" };

/** Si jugar en ese modo es una trampa. */
export const isCheatMode = (mode: GameMode) => mode === "creative" || mode === "spectator";
