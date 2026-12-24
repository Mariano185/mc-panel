import { useRef } from "react";

/** En `sessionStorage`: sobrevive a recargar o cambiar de pantalla, y se borra al cerrar la pestaña. */
const STORAGE_KEY = "mc-panel:comandos";
const MAX_COMMANDS = 50;

function load(): string[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((command) => typeof command === "string") : [];
  } catch {
    return [];
  }
}

function save(commands: string[]) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(commands));
  } catch {
    // Si el navegador no deja guardar, el historial dura hasta que se recarga.
  }
}

/**
 * Los comandos que se mandaron desde esta pestaña, para recorrerlos con las flechas como en una terminal.
 * Lo que se estaba escribiendo antes de subir vuelve al bajar hasta el final.
 */
export function useCommandHistory() {
  const commands = useRef<string[] | null>(null);
  /** Cuál se está mostrando. null mientras se escribe uno nuevo. */
  const position = useRef<number | null>(null);
  const draft = useRef("");
  const all = () => (commands.current ??= load());

  return {
    remember(command: string) {
      const list = all();
      if (list.at(-1) !== command) commands.current = [...list, command].slice(-MAX_COMMANDS);
      save(commands.current!);
      position.current = null;
    },
    /** El anterior, o null si no hay. */
    older(current: string): string | null {
      const list = all();
      if (position.current === null) {
        if (list.length === 0) return null;
        draft.current = current;
        position.current = list.length;
      }
      if (position.current === 0) return null;
      return list[--position.current]!;
    },
    /** El siguiente, o lo que se estaba escribiendo al llegar al final. null si ya se está ahí. */
    newer(): string | null {
      if (position.current === null) return null;
      const list = all();
      if (++position.current < list.length) return list[position.current]!;
      position.current = null;
      return draft.current;
    },
    /** Lo que se muestra ya no es del historial, por ejemplo al usar un botón rápido. */
    leave() {
      position.current = null;
    },
  };
}
