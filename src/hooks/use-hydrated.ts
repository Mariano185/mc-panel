import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** false mientras la página se arma en el panel: ahí no se sabe, por ejemplo, la zona horaria del navegador. */
export const useHydrated = () => useSyncExternalStore(subscribe, () => true, () => false);
