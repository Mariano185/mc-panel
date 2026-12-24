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

/** Una sola línea de texto: sin saltos ni caracteres de control que la consola pueda interpretar. */
export const line = (maxLength: number): Check<string> => (value, name) => {
  if (typeof value !== "string" || value.trim() === "") return invalid(`Falta completar "${name}".`);
  if (value.length > maxLength) return invalid(`"${name}" es demasiado largo.`);
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) return invalid(`"${name}" tiene que ser una sola línea.`);
  return value.trim();
};

export const flag: Check<boolean | undefined> = (value, name) =>
  value === undefined || typeof value === "boolean" ? value : invalid(`"${name}" tiene que ser sí o no.`);

/** Un nombre de jugador de Minecraft. Deja afuera los selectores como @a. */
export const playerName: Check<string> = (value, name) =>
  typeof value === "string" && /^[A-Za-z0-9_]{1,16}$/.test(value) ? value : invalid(`"${name}" no es un nombre de jugador válido.`);

export const oneOf = <T extends string>(options: readonly T[]): Check<T> => (value, name) =>
  options.find((option) => option === value) ?? invalid(`"${name}" tiene que ser uno de: ${options.join(", ")}.`);
