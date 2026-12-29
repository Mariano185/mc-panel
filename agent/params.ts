import { ActionError } from "./action-error.ts";

export type Check<T> = (value: unknown, name: string) => T;

type Shape = Record<string, Check<unknown>>;
type Checked<S extends Shape> = { [K in keyof S]: ReturnType<S[K]> };

/** Acepta solo un objeto con exactamente los campos declarados. */
export function params<S extends Shape>(shape: S): (value: unknown) => Checked<S> {
  return (value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new ActionError("invalid_params", "Los parámetros tienen que ser un objeto.");
    }
    if (Object.keys(value).some((key) => !Object.hasOwn(shape, key))) {
      throw new ActionError("invalid_params", "Hay un parámetro que esta acción no acepta.");
    }
    const input = value as Record<string, unknown>;
    return Object.fromEntries(Object.entries(shape).map(([key, check]) => [key, check(input[key], key)])) as Checked<S>;
  };
}

function invalid(message: string): never {
  throw new ActionError("invalid_params", message);
}

export const flag: Check<boolean | undefined> = (value, name) =>
  value === undefined || typeof value === "boolean" ? value : invalid(`"${name}" tiene que ser sí o no.`);

/** Un dato que puede faltar. */
export const optional = <T>(check: Check<T>): Check<T | undefined> => (value, name) => (value === undefined ? undefined : check(value, name));

/** El número con el que se identifica algo, como un renglón de la bitácora. */
export const itemId: Check<number> = (value, name) =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : invalid(`"${name}" tiene que ser un número entero.`);

/** Lo más largo que puede ser un nombre de jugador en Minecraft. */
export const PLAYER_NAME_MAX_LENGTH = 16;

/** Si es un nombre de jugador de Minecraft: letras sin tilde, números y guiones bajos. Deja afuera los selectores como @a. */
export const isPlayerName = (value: unknown): value is string =>
  typeof value === "string" && value.length <= PLAYER_NAME_MAX_LENGTH && /^[A-Za-z0-9_]+$/.test(value);

/** Un nombre escrito siempre igual, para buscarlo: las mayúsculas no cuentan. */
export const nameKey = (name: string) => name.toLowerCase();

/** Si dos nombres son el mismo: las mayúsculas no cuentan. Así se buscan los jugadores y la lista blanca. */
export const sameName = (a: string, b: string) => nameKey(a) === nameKey(b);

/** Un nombre de jugador de Minecraft. Deja afuera los selectores como @a. */
export const playerName: Check<string> = (value, name) => (isPlayerName(value) ? value : invalid(`"${name}" no es un nombre de jugador válido.`));

/** Un nombre de alguien que jugó, como lo escribe el server. Los de Bedrock pueden llevar un punto adelante. */
export const SEEN_NAME = String.raw`\.?[A-Za-z0-9_]{1,16}`;
const WHOLE_NAME = new RegExp(`^${SEEN_NAME}$`);
/** Es más amplio que `isPlayerName`: hoy, sobre un nombre con punto no se puede actuar, solo mirar. */
export const isSeenName = (value: unknown): value is string => typeof value === "string" && WHOLE_NAME.test(value);
export const seenName: Check<string> = (value, name) => (isSeenName(value) ? value : invalid(`"${name}" no es un nombre de jugador válido.`));

/** El nombre de la cuenta que pide algo. Es solo un texto: quién es lo sabe el panel. */
export function accountName(value: unknown): string {
  if (typeof value === "string" && value.trim() !== "" && /^\P{C}{1,64}$/u.test(value)) return value;
  throw new ActionError("invalid_request", "Falta decir qué cuenta lo pide.");
}

export const oneOf = <T extends string>(options: readonly T[]): Check<T> => (value, name) =>
  options.find((option) => option === value) ?? invalid(`"${name}" tiene que ser uno de: ${options.join(", ")}.`);
