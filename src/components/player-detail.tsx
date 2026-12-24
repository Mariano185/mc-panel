import { useEffect, useRef } from "react";
import type { Player, ServerStatus, Whitelist } from "../../agent/minecraft-server.ts";
import { banText, playerStats, statusText } from "@/lib/players";
import { DAY } from "./landscape";
import { PlayerActions } from "./player-actions";
import { type Pose, WalkerDrawing } from "./walker-drawing";
import "../styles/landscape.css";
import "../styles/player-landscape.css";

/** Saluda si está conectado, duerme si no y, si está baneado, queda quieto tras las rejas. */
const POSES: Record<Player["status"], Pose> = { online: "greet", offline: "sleep", banned: "idle" };

interface Props {
  /** El que pide la dirección de la página. */
  name: string | null;
  /** Lo que se sabe de él, si está en la lista. */
  player: Player | undefined;
  status: ServerStatus;
  /** Para saber si alguien que sale puede volver a entrar. null si no se sabe. */
  whitelist: Whitelist | null;
  /** La hora del agente. */
  now: number;
}

/** El jugador elegido: su muñequito grande, cómo está, lo que se le puede hacer y sus números. */
export function PlayerDetail({ name, player, status, whitelist, now }: Props) {
  const content = useRef<HTMLDivElement>(null);
  // Si el detalle quedó abajo de la tabla, como en el celular, se baja hasta él.
  useEffect(() => {
    const box = content.current?.getBoundingClientRect();
    if (name && box && (box.top > innerHeight * 0.75 || box.bottom < 0)) content.current!.scrollIntoView({ block: "start" });
  }, [name]);
  return (
    <aside aria-label="Detalle del jugador" className="bg-card lg:row-span-2">
      <div ref={content} className="lg:sticky lg:top-0">
        {!name ? (
          <p className="text-muted-foreground px-4 py-8 md:px-8">Elegí a alguien de la lista para ver sus números.</p>
        ) : !player ? (
          <div className="px-4 py-8 md:px-8">
            <h2 className="text-2xl font-bold [overflow-wrap:anywhere]">{name}</h2>
            <p className="text-muted-foreground mt-1">No hay ningún jugador con ese nombre.</p>
          </div>
        ) : (
          <>
            <PlayerLandscape key={player.name} player={player} />
            <div className="flex flex-col gap-5 px-4 py-6 md:px-8">
              <div>
                <h2 className="text-2xl font-bold [overflow-wrap:anywhere]">{player.name}</h2>
                <p className="text-muted-foreground mt-1">
                  {statusText(player, now)}
                  {banText(player) && `. ${banText(player)}`}
                </p>
              </div>
              {/* En solo lectura no hay botones, como en el Inicio: el aviso de arriba dice por qué. */}
              {!status.readOnly && <PlayerActions player={player} status={status} whitelist={whitelist} />}
              <dl className="grid grid-cols-2 gap-4">
                {playerStats(player).map(({ label, value }) => (
                  <div key={label} className="flex flex-col-reverse">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}

/**
 * Un pedazo de paisaje con el muñequito grande. Es decorativo: lo que cuenta está escrito al lado.
 * Siempre es de día: acá el cielo no cuenta el estado del server, que se ve en el Inicio.
 */
function PlayerLandscape({ player }: { player: Player }) {
  const pose = POSES[player.status];
  return (
    <div className="landscape player-landscape" data-state="running" aria-hidden="true">
      <div className="sky sky-day" />
      <svg className="player-cloud" width="160" height="40" viewBox="0 0 160 40" shapeRendering="crispEdges">
        <path fill="#ffffff" d="M40 0h80v20h40v20h-160v-20h40z" />
      </svg>
      <svg className="player-ground" width="1200" height="230" viewBox="0 0 1200 230" shapeRendering="crispEdges">
        <path fill={DAY.far} d="M0 130H420V110H560V130H680V90H760V110H1200V230H0Z" />
        <path fill={DAY.grass} d="M0 170H1200V230H0Z" />
        <path fill={DAY.dirt} d="M0 190H1200V230H0Z" />
      </svg>
      <div className="player-figure">
        <WalkerDrawing name={player.name} pose={pose} scale={4} />
      </div>
      {pose === "sleep" && (
        <div className="snores">
          <span className="snore">z</span>
          <span className="snore">z</span>
        </div>
      )}
      {player.status === "banned" && (
        <svg className="bars" width="112" height="150" viewBox="0 0 112 150" shapeRendering="crispEdges">
          <path fill="#4c4e4a" d="M0 0h112v10h-112zM0 140h112v10h-112zM4 10h8v130h-8zM28 10h8v130h-8zM52 10h8v130h-8zM76 10h8v130h-8zM100 10h8v130h-8z" />
        </svg>
      )}
    </div>
  );
}
