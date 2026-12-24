import { useEffect, useRef } from "react";

/**
 * Para un grupo cuyos botones aparecen y desaparecen cuando cambia `moment`. Si desaparece el que
 * tenía el foco, lo toma el grupo: si no, quien usa el teclado vuelve al principio de la página.
 */
export function useKeptFocus<E extends HTMLElement>(moment: string) {
  const ref = useRef<E>(null);
  const inside = useRef(false);
  useEffect(() => {
    if (inside.current && document.activeElement === document.body) ref.current!.focus();
  }, [moment]);
  return { ref, tabIndex: -1, onFocus: () => void (inside.current = true), onBlur: () => void (inside.current = false) };
}
