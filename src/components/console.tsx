import { useState } from "react";
import { useLive } from "@/hooks/use-live";
import { CONSOLE_FILTERS, type ConsoleFilter, emptyMessage, visibleLines } from "@/lib/console";
import type { Permissions } from "@/lib/permissions";
import { CommandLine } from "./command-line";
import { ConsoleLog } from "./console-log";

/**
 * La consola: lo que va diciendo el server, con filtros y un buscador que también se aplican a lo que llega,
 * y una línea para mandarle comandos, si esta cuenta puede.
 */
export function Console({ can }: { can: Permissions }) {
  const { snapshot } = useLive();
  const [filter, setFilter] = useState<ConsoleFilter>("all");
  const [search, setSearch] = useState("");
  const [showRcon, setShowRcon] = useState(false);
  /** Cuántos comandos se mandaron: con cada uno se vuelve a lo último. */
  const [sent, setSent] = useState(0);
  const view = { filter, search, showRcon };
  const lines = snapshot ? visibleLines(snapshot.console, view) : [];
  // Solo hace falta saber por qué no se ve nada cuando no se ve nada.
  const empty = !snapshot ? "Cargando el registro…" : lines.length === 0 ? emptyMessage(snapshot.console, view) : "";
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
      <ConsoleLog lines={lines} view={`${filter} ${showRcon} ${search} ${sent}`} empty={empty} />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          {can.commands && (
            <CommandLine
              status={snapshot?.status ?? null}
              managesPower={can.power}
              onSent={() => {
                // Con un filtro o una búsqueda, la respuesta podría no verse.
                setFilter("all");
                setSearch("");
                setSent((count) => count + 1);
              }}
            />
          )}
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 self-end lg:self-start">
          <input type="checkbox" checked={showRcon} onChange={(event) => setShowRcon(event.target.checked)} className="accent-primary size-5" />
          Mostrar líneas de RCON
        </label>
      </div>
    </div>
  );
}
