import { useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "./use-reduced-motion";

/** Lleva hasta su lugar nuevo, de a poco, a un elemento que se corrió `moved` píxeles hacia abajo. */
function glide(element: HTMLElement, moved: number) {
  // Si todavía se estaba moviendo por lo anterior, sigue desde donde se lo ve.
  const current = new DOMMatrix(getComputedStyle(element).transform).m42;
  element.animate({ transform: [`translateY(${current - moved}px)`, "none"] }, { duration: 300, easing: "ease-out" });
}

/** Para un elemento que tiene arriba algo que crece o se achica cuando cambia `cause`. */
export function useGlide<E extends HTMLElement>(cause: unknown) {
  const ref = useRef<E>(null);
  const previous = useRef({ cause, top: 0 });
  const still = useReducedMotion();
  useLayoutEffect(() => {
    const { offsetTop } = ref.current!;
    const moved = offsetTop - previous.current.top;
    if (!still && moved !== 0 && previous.current.cause !== cause) glide(ref.current!, moved);
    previous.current = { cause, top: offsetTop };
  });
  return ref;
}

/** Para una lista que se suma por arriba. `first` es el `data-id` del primer renglón. */
export function useGlidingList<E extends HTMLElement>(first: number | undefined) {
  const ref = useRef<E>(null);
  const previous = useRef(first);
  const still = useReducedMotion();
  useLayoutEffect(() => {
    const pushed = ref.current!.querySelector<HTMLElement>(`[data-id="${previous.current}"]`)?.offsetTop ?? 0;
    previous.current = first;
    if (!still && pushed > 0) glide(ref.current!, pushed);
  }, [first, still]);
  return ref;
}
