import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    removeEventListener("popstate", listener);
  };
}

/**
 * La parte de la dirección de la página que empieza con `?`. Cambia al volver atrás o adelante, y con `goTo`.
 * `initial` es la que se usó para armar la página en el panel.
 */
export function useAddressSearch(initial: string): string {
  return useSyncExternalStore(subscribe, () => location.search, () => initial);
}

/** Cambia lo que sigue a la dirección, sin recargar la página. Con `push` queda un paso más para volver atrás; si no, se reemplaza el actual. */
export function goTo(search: string, { push }: { push: boolean }) {
  const url = location.pathname + search;
  if (push) history.pushState(null, "", url);
  else history.replaceState(null, "", url);
  for (const listener of listeners) listener();
}
