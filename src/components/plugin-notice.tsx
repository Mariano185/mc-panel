import type { PluginState } from "../../agent/minecraft-server.ts";

const NOTICES: Record<Exclude<PluginState, "recording">, string> = {
  missing: "Falta el plugin que anota las trampas en este server: si alguien hizo alguna, no está acá.",
  not_loaded: "El server arrancó sin el plugin que anota las trampas: lo que hagan ahora no queda anotado.",
  failing: "No se puede leer o guardar lo que anota el plugin de las trampas: puede faltar lo último.",
};

/** Avisa si el plugin no está anotando: sin eso, una lista vacía parecería que nadie hizo trampa. */
export function PluginNotice({ plugin }: { plugin: PluginState }) {
  // Vacío no ocupa lugar, pero está: así, si aparece después, los lectores de pantalla lo dicen.
  return <div role="status" className="empty:absolute">{plugin !== "recording" && <p className="border-cheat bg-card border-l-4 px-3 py-2">{NOTICES[plugin]}</p>}</div>;
}
