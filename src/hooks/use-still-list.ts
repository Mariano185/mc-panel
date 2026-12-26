import { useLayoutEffect, useRef } from "react";

/**
 * Para una lista que se suma por arriba: si la página está corrida, lo que se está leyendo queda en su lugar. Algunos
 * navegadores lo hacen solos, pero no todos. Los renglones llevan su `data-id`, y la lista, `position: relative` y
 * `overflow-anchor: none`.
 */
export function useStillList<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const first = useRef<{ id: string; top: number } | null>(null);
  useLayoutEffect(() => {
    const row = (selector: string) => ref.current!.querySelector<HTMLElement>(selector);
    const previous = first.current;
    const pushed = previous ? (row(`[data-id="${previous.id}"]`)?.offsetTop ?? previous.top) - previous.top : 0;
    if (pushed > 0 && scrollY > 0) scrollBy({ top: pushed, behavior: "instant" });
    const now = row("[data-id]");
    first.current = now && { id: now.dataset.id!, top: now.offsetTop };
  });
  return ref;
}
