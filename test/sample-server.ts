import { cpSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Los jugadores de `agent/samples/server/`, por el número con el que termina su UUID. */
export const SAMPLE_IDS = { MateAmargo: 1, Lunita22: 2, Cactus_7: 3, RompeTodo99: 4, ElZorroDeAntes: 5, ElZorro: 6, PampaDev: 7, NuncaEntro: 8, sinNombre: 9 } as const;
export type SamplePlayer = keyof typeof SAMPLE_IDS;
export const sampleId = (player: SamplePlayer) => `00000000-0000-4000-8000-00000000000${SAMPLE_IDS[player]}`;

/**
 * Una copia de la carpeta de server inventada, para que cada prueba la cambie. Quien la pide la borra.
 * `lastPlayed`: cuándo guardó el server las estadísticas de cada uno por última vez, que es la fecha de su archivo.
 */
export function copySampleServer(lastPlayed: Partial<Record<SamplePlayer, number>> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  cpSync(fileURLToPath(new URL("../agent/samples/server/", import.meta.url)), dir, { recursive: true });
  const statsPath = (player: SamplePlayer) => join(dir, "world", "players", "stats", `${sampleId(player)}.json`);
  const write = (path: string, text: string, at?: number) => {
    writeFileSync(path, text);
    if (at !== undefined) utimesSync(path, at / 1000, at / 1000);
  };
  for (const [player, at] of Object.entries(lastPlayed)) utimesSync(statsPath(player as SamplePlayer), at / 1000, at / 1000);
  return {
    dir,
    /** Como cuando el server guarda las estadísticas de un jugador. */
    saveStats: (player: SamplePlayer, custom: Record<string, unknown>, at?: number) =>
      write(statsPath(player), JSON.stringify({ stats: { "minecraft:custom": custom }, DataVersion: 4700 }), at),
    /** Como cuando el server guarda dónde está y qué lleva encima un jugador: el agente no lee ese archivo, solo su fecha. */
    saveData: (player: SamplePlayer, at: number) => {
      mkdirSync(join(dir, "world", "players", "data"), { recursive: true });
      write(join(dir, "world", "players", "data", `${sampleId(player)}.dat`), "no se lee", at);
    },
    statsPath,
    write: (file: string, content: unknown, at?: number) => write(join(dir, file), typeof content === "string" ? content : JSON.stringify(content), at),
  };
}
