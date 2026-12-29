import { type MouseEvent, useState } from "react";
import type { Player } from "../../agent/minecraft-server.ts";
import { goTo, useAddressSearch } from "@/hooks/use-address";
import { useAgentNow } from "@/hooks/use-agent-now";
import { useHydrated } from "@/hooks/use-hydrated";
import { useLive } from "@/hooks/use-live";
import type { Snapshot } from "@/lib/live";
import type { Permissions } from "@/lib/permissions";
import {
  emptyMessage, formatCount, formatPlayed, PLAYER_FILTERS, PLAYER_ORDERS, type PlayerFilter, type PlayerOrder, playersSearch, type PlayersAddress,
  type PlayersView, readAddress, sinceText, STATUS_NAMES, unnamedWarning, visiblePlayers,
} from "@/lib/players";
import { cn } from "@/lib/utils";
import { PlayerDetail } from "./player-detail";
import { WalkerFace } from "./walker-drawing";
import { WhitelistSection } from "./whitelist";

/** Cómo queda ordenada cada columna cuando se ordena por ella. */
const SORTED: Record<PlayerOrder, "ascending" | "descending" | "other"> = { name: "ascending", status: "other", played: "descending", deaths: "descending" };
const DOTS: Record<Player["status"], string> = { online: "bg-primary", offline: "bg-muted-foreground", banned: "bg-banned" };

/**
 * Todos los que jugaron alguna vez, con un orden, un filtro y un buscador, y el detalle del que se elija.
 * El elegido, el orden y el filtro van en la dirección de la página: `search` es la que se usó para armarla, y `can` lo que puede esta cuenta.
 */
export function Players({ initial, search, can }: { initial: Snapshot | null; search: string; can: Permissions }) {
  const snapshot = useLive().snapshot ?? initial;
  const address = readAddress(useAddressSearch(search));
  if (!snapshot) {
    return (
      <div className="px-4 py-6 md:px-8">
        <h1 className="font-display text-4xl leading-none font-semibold">Jugadores</h1>
        <p className="text-muted-foreground mt-4">Esperando al agente…</p>
      </div>
    );
  }
  return <PlayersScreen snapshot={snapshot} address={address} can={can} />;
}

function PlayersScreen({ snapshot: { status, players, whitelist }, address, can }: { snapshot: Snapshot; address: PlayersAddress; can: Permissions }) {
  const now = useAgentNow(status);
  // La página llega armada desde el panel: hasta que React se engancha, los controles no harían nada o quedarían desfasados.
  const hydrated = useHydrated();
  const [search, setSearch] = useState("");
  const manages = can.moderate && !status.readOnly;
  const view: PlayersView = { ...address, search };
  // El orden y el filtro reemplazan la dirección: volver atrás es volver al jugador de antes.
  const change = (changes: Partial<PlayersAddress>) => goTo(playersSearch({ ...address, ...changes }), { push: false });
  const pick = (event: MouseEvent<HTMLAnchorElement>, name: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (name !== address.player) goTo(playersSearch({ ...address, player: name }), { push: true });
  };
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] lg:grid-rows-[auto_1fr]">
      <div className="flex min-w-0 flex-col gap-4 px-4 py-6 md:px-8">
        <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <h1 className="font-display text-4xl leading-none font-semibold">Jugadores</h1>
          <label className="w-full sm:ml-auto sm:w-60">
            <span className="sr-only">Buscar jugador</span>
            <input
              type="search"
              disabled={!hydrated}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar jugador"
              className="bg-card border-input placeholder:text-muted-foreground h-11 w-full rounded-md border px-3"
            />
          </label>
        </header>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div role="group" aria-label="Mostrar" className="flex flex-wrap gap-1">
            {Object.entries(PLAYER_FILTERS).map(([key, label]) => (
              <button
                key={key}
                type="button"
                disabled={!hydrated}
                aria-pressed={key === address.filter}
                onClick={() => change({ filter: key as PlayerFilter })}
                className="hover:bg-muted aria-pressed:bg-muted min-h-11 rounded-md px-3 font-medium aria-pressed:font-semibold"
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-3 sm:ml-auto">
            Ordenar por
            <select
              disabled={!hydrated}
              value={address.order}
              onChange={(event) => change({ order: event.target.value as PlayerOrder })}
              className="bg-card border-input h-11 rounded-md border px-2"
            >
              {Object.entries(PLAYER_ORDERS).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </label>
        </div>
        {status.unnamedOnline > 0 && <p className="bg-muted rounded-md px-3 py-2">{unnamedWarning(status.unnamedOnline)}</p>}
        {/* Vale también para el detalle, que está al lado. */}
        {players.some((player) => player.status === "online") && (
          <p className="text-muted-foreground text-sm">Los números de los que están conectados pueden venir atrasados: el server los guarda cada tanto.</p>
        )}
        <PlayersTable players={players} view={view} now={now} onPick={pick} />
      </div>
      <PlayerDetail name={address.player} player={players.find(({ name }) => name === address.player)} status={status} manages={manages} whitelist={whitelist} now={now} />
      {/* Abajo de la tabla, y en el celular después del detalle. Si no se sabe cómo está, no se muestra. */}
      {whitelist && (
        <div className="px-4 pb-8 max-lg:pt-6 md:px-8 lg:col-start-1">
          <WhitelistSection whitelist={whitelist} players={players} status={status} manages={manages} />
        </div>
      )}
    </div>
  );
}

interface TableProps {
  players: Player[];
  view: PlayersView;
  now: number;
  onPick: (event: MouseEvent<HTMLAnchorElement>, name: string) => void;
}

/** En el celular no entra la columna del estado: va abajo del nombre. */
function PlayersTable({ players, view, now, onPick }: TableProps) {
  const shown = visiblePlayers(players, view);
  const sort = (order: PlayerOrder) => (view.order === order ? SORTED[order] : undefined);
  const cell = "py-2 pr-3 first:pl-2 last:pr-0";
  return (
    <div>
      <table className="w-full tabular-nums">
        <caption className="sr-only">Jugadores</caption>
        <thead>
          <tr className="text-muted-foreground border-b text-left align-bottom">
            <th scope="col" aria-sort={sort("name")} className={cn(cell, "font-medium")}>Jugador</th>
            <th scope="col" aria-sort={sort("status")} className={cn(cell, "font-medium max-sm:hidden")}>Estado</th>
            <th scope="col" aria-sort={sort("played")} className={cn(cell, "font-medium")}>Tiempo jugado</th>
            <th scope="col" aria-sort={sort("deaths")} className={cn(cell, "font-medium")}>Muertes</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((player) => {
            const { name, status, playedMinutes, deaths } = player;
            const current = name === view.player;
            return (
              <tr key={name} className={cn("border-b", current && "bg-muted/60")}>
                <th scope="row" className={cn(cell, "text-left font-normal")}>
                  <a
                    href={playersSearch({ order: view.order, filter: view.filter, player: name })}
                    aria-current={current ? "true" : undefined}
                    onClick={(event) => onPick(event, name)}
                    className="text-link-light flex min-h-11 items-center gap-3 font-semibold hover:underline"
                  >
                    <WalkerFace name={name} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
                  </a>
                  <span className="text-muted-foreground block pb-1 text-sm sm:hidden">
                    {STATUS_NAMES[status]} <span className="whitespace-nowrap">{sinceText(player, now)}</span>
                  </span>
                </th>
                <td className={cn(cell, "max-sm:hidden")}>
                  <span className="flex items-center gap-2">
                    <span aria-hidden="true" className={cn("size-2 shrink-0", DOTS[status])} />
                    <span>
                      {STATUS_NAMES[status]} <span className="text-muted-foreground whitespace-nowrap">{sinceText(player, now)}</span>
                    </span>
                  </span>
                </td>
                <td className={cell}>{formatPlayed(playedMinutes)}</td>
                <td className={cell}>{formatCount(deaths)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p role="status" className="text-muted-foreground py-4">{shown.length === 0 && emptyMessage(players, view)}</p>
    </div>
  );
}
