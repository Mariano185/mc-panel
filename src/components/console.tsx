import { useState } from "react";
import { useLive } from "@/hooks/use-live";
import { CONSOLE_FILTERS, type ConsoleFilter, visibleLines } from "@/lib/console";
import { ConsoleLog } from "./console-log";

/** Qué decir cuando no se ve ninguna línea. La búsqueda cubre solo lo cargado: lo dice. */
function emptyMessage(loaded: boolean, filter: ConsoleFilter, search: string): string {
  if (!loaded) return "Cargando el registro…";
  if (search.trim()) return `Ninguna línea cargada coincide con “${search.trim()}”.`;
  return filter === "all" ? "Todavía no hay líneas." : "No hay líneas de este tipo entre las cargadas.";
}

/** La consola: lo que va diciendo el server, con filtros y un buscador que también se aplican a lo que llega. */
export function Console() {
  const { snapshot } = useLive();
  const [filter, setFilter] = useState<ConsoleFilter>("all");
  const [search, setSearch] = useState("");
  const [showRcon, setShowRcon] = useState(false);
  const lines = snapshot ? visibleLines(snapshot.console, { filter, search, showRcon }) : [];
  return (
    <div className="flex flex-col gap-4 px-4 py-6 md:px-8">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <h1 className="font-display text-4xl leading-none font-semibold">Consola</h1>
        <div role="group" aria-label="Qué mostrar" className="flex flex-wrap gap-1">
          {Object.entries(CONSOLE_FILTERS).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === filter}
              onClick={() => setFilter(key as ConsoleFilter)}
              className="hover:bg-muted aria-pressed:bg-muted min-h-11 rounded-md px-3 font-medium aria-pressed:font-semibold"
            >
              {label}
            </button>
          ))}
        </div>
        <label className="w-full sm:ml-auto sm:w-60">
          <span className="sr-only">Buscar en el registro</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar"
            className="bg-card border-input placeholder:text-muted-foreground h-11 w-full rounded-md border px-3"
          />
        </label>
      </header>
      <ConsoleLog lines={lines} view={`${filter} ${showRcon} ${search}`} empty={emptyMessage(snapshot !== null, filter, search)} />
      <label className="flex min-h-11 cursor-pointer items-center gap-3 self-end">
        <input type="checkbox" checked={showRcon} onChange={(event) => setShowRcon(event.target.checked)} className="accent-primary size-5" />
        Mostrar líneas de RCON
      </label>
    </div>
  );
}
