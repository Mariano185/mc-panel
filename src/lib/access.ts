import { EventEmitter } from "node:events";

const changes = new EventEmitter().setMaxListeners(0);

/** Se llama después de cambiar lo que alguien puede ver, para que se entere lo que tiene abierto. */
export const accessChanged = () => void changes.emit("change");

/** Llama a `check` cada vez que a alguien le cambia lo que puede ver. Devuelve la función para dejar de hacerlo. */
export function onAccessChange(check: () => void): () => void {
  changes.on("change", check);
  return () => changes.off("change", check);
}
