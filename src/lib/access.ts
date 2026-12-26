import { EventEmitter } from "node:events";

const changes = new EventEmitter().setMaxListeners(0);

/** Se llama después de sacarle a alguien algo que podía ver, para que se entere lo que tiene abierto. */
export const accessChanged = () => void changes.emit("change");

/** Llama a `check` cada vez que a alguien se le saca algo. Devuelve la función para dejar de hacerlo. */
export function onAccessChange(check: () => void): () => void {
  changes.on("change", check);
  return () => changes.off("change", check);
}
