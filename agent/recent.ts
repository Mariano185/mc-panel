import type { ActivityItem, ConsoleLine, MetricsSample } from "./minecraft-server.ts";

/** Lo que cuenta como reciente: la última hora. */
export const RECENT_MS = 60 * 60 * 1000;
/** Las muestras llegan mucho más seguido de lo que hace falta para dibujar una hora. */
export const KEEP_EVERY_MS = 30 * 1000;
/** Cuántas de las últimas cosas de la bitácora, o de las últimas trampas, se tienen a mano. */
export const LATEST_ITEMS = 50;
/** Las líneas útiles de la consola que se conservan. */
const CONSOLE_LINES = 500;
/** Las de RCON van aparte y son menos: si no, las consultas automáticas taparían lo importante. */
const RCON_LINES = 100;
/** Lo que ocupan todas juntas, en letras: se mandan enteras cada vez que alguien abre la consola. */
const CONSOLE_LENGTH = 1_000_000;

/** Suma una muestra a las de la última hora. Guarda una cada tanto, y siempre la más nueva. */
export function addSample(samples: MetricsSample[], sample: MetricsSample): MetricsSample[] {
  const recent = samples.filter(({ at }) => at > sample.at - RECENT_MS);
  const lastKept = recent.at(-2);
  if (lastKept && sample.at - lastKept.at < KEEP_EVERY_MS) recent.pop();
  return [...recent, sample];
}

/**
 * El número de un renglón nuevo de la bitácora: siempre más alto que el anterior, y sacado de la hora, o al azar si el reloj no avanzó. Si fueran de corrido, un
 * salto le diría a quien no ve la consola que en el medio hubo un comando.
 */
export const nextId = (last: number, now: number): number => (now > last ? now : last + 1 + Math.floor(Math.random() * 1000));

/** Suma algo a las últimas cosas que pasaron. */
export const addLatest = <T>(items: T[], latest: T): T[] => [...items, latest].slice(-LATEST_ITEMS);

/** Suma algo a lo último de la bitácora. Los comandos se cuentan aparte, para que no tapen lo demás. */
export function addActivity(items: ActivityItem[], latest: ActivityItem): ActivityItem[] {
  const sameClass = ({ kind }: ActivityItem) => (kind === "command") === (latest.kind === "command");
  const next = [...items, latest];
  if (next.filter(sameClass).length > LATEST_ITEMS) next.splice(next.findIndex(sameClass), 1);
  return next;
}

/** Suma una línea a la consola. Si se pasa del límite de su clase, se va la más vieja de esa clase. */
export function addConsoleLine(lines: ConsoleLine[], latest: ConsoleLine): ConsoleLine[] {
  const sameClass = (line: ConsoleLine) => (line.kind === "rcon") === (latest.kind === "rcon");
  const next = [...lines, latest];
  if (next.filter(sameClass).length > (latest.kind === "rcon" ? RCON_LINES : CONSOLE_LINES)) next.splice(next.findIndex(sameClass), 1);
  let length = next.reduce((total, { text }) => total + text.length, 0);
  while (length > CONSOLE_LENGTH) length -= next.shift()!.text.length;
  return next;
}
