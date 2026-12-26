import { useSyncExternalStore } from "react";
import { applyEvent, type Live, type LiveEvent } from "@/lib/live";
import { serverApi } from "@/lib/server-api";

/** Sin noticias por más de dos latidos, la conexión está muerta aunque el navegador no lo sepa. */
const SILENCE_MS = 45_000;
const RETRY_MS = 2000;
const RECOVER_TIMEOUT_MS = 10_000;

const NOTHING_YET: Live = { connection: "connecting", snapshot: null };

/** Una sola conexión por página, compartida entre todos los componentes que la usan. */
let live = NOTHING_YET;
let source: EventSource | undefined;
let silence: ReturnType<typeof setTimeout> | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let frame: number | undefined;
const listeners = new Set<() => void>();

/**
 * Pueden llegar cientos de cambios por segundo: se dibujan juntos, a lo sumo una vez por cuadro.
 * Con la pestaña en segundo plano no se dibuja nada, pero lo último queda guardado.
 */
function update(next: Live) {
  live = next;
  frame ??= requestAnimationFrame(() => {
    frame = undefined;
    for (const listener of listeners) listener();
  });
}

function connect() {
  disconnect();
  source = new EventSource(`${serverApi()}/events`);
  source.onopen = watchSilence;
  source.onmessage = ({ data }) => {
    watchSilence();
    const event = JSON.parse(data) as LiveEvent;
    if (event.type === "access") {
      // Le cambiaron lo que puede ver: la página se arma de nuevo, con el menú y las pantallas que ahora le tocan.
      if (document.querySelector<HTMLElement>("[data-access]")!.dataset.access !== event.access) location.reload();
    }
    update(applyEvent(live, event));
  };
  source.onerror = () => {
    // El navegador reintenta solo, salvo que el panel haya contestado con un error.
    if (source?.readyState === EventSource.CLOSED) void recover();
    else update({ ...live, connection: "panel_down" });
  };
  watchSilence();
}

function disconnect() {
  source?.close();
  clearTimeout(silence);
  clearTimeout(retry);
}

function watchSilence() {
  clearTimeout(silence);
  silence = setTimeout(() => {
    update({ ...live, connection: "panel_down" });
    connect();
  }, SILENCE_MS);
}

async function recover() {
  clearTimeout(silence);
  // EventSource no dice por qué lo rechazaron: hay que preguntar aparte.
  const response = await fetch(`${serverApi()}/events`, { method: "HEAD", signal: AbortSignal.timeout(RECOVER_TIMEOUT_MS) }).catch(() => null);
  if (response?.status === 401) return location.assign("/login");
  // Lo sacaron del server. Al recargar, el panel le dice que acá no hay nada.
  if (response?.status === 404) return location.reload();
  update({ ...live, connection: response?.status === 429 ? "too_many_tabs" : "panel_down" });
  if (listeners.size > 0) retry = setTimeout(connect, RETRY_MS);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) connect();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) disconnect();
  };
}

/** Lo que pasa en el server, en vivo. */
export function useLive(): Live {
  return useSyncExternalStore(subscribe, () => live, () => NOTHING_YET);
}
