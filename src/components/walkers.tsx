import { useRef, useState } from "react";
import type { ConsoleLine } from "../../agent/minecraft-server.ts";
import { useWalk } from "@/hooks/use-walk";
import { inBubble } from "@/lib/bubbles";
import { capacity, SPACING, type Walker } from "@/lib/walk";
import type { PlayerBasics } from "@/lib/live";
import { cn } from "@/lib/utils";
import { WalkerDrawing } from "./walker-drawing";
import "../styles/walkers.css";

/** La mitad del ancho máximo de `.bubble`: más cerca del borde que eso, se corre para no quedar cortado. */
const HALF_BUBBLE = 115;

/** Lo último que dijo cada uno, si fue recién. */
function recentChat(lines: ConsoleLine[], now: number) {
  const recent = new Map<string, string>();
  for (const line of lines.slice(-50)) if (line.player && inBubble(line, now)) recent.set(line.player, line.text);
  return recent;
}

/** Los conectados, caminando por el paisaje, o volando si están en creativo. `now` es la hora del agente. */
export function Walkers({ players, lines, now }: { players: PlayerBasics[]; lines: ConsoleLine[]; now: number }) {
  const floor = useRef<HTMLDivElement>(null);
  const chat = recentChat(lines, now);
  const { width, walkers } = useWalk(floor, players.map(({ name }) => name), [...chat.keys()]);
  const flying = new Set(players.filter(({ creative }) => creative).map(({ name }) => name));
  // Hasta que se mide el piso no se sabe cuántos entran.
  const missing = width === 0 ? 0 : players.length - capacity(width);
  return (
    <>
      <div ref={floor} className="walkers">
        {walkers.map((walker, i) => (
          <PlacedWalker key={walker.name} walker={walker} floorWidth={width} flies={flying.has(walker.name)} raised={i % 2 === 1 && !flying.has(walker.name)} says={walker.leaving ? undefined : chat.get(walker.name)} />
        ))}
      </div>
      {missing > 0 && <p className="bg-background text-foreground absolute right-4 bottom-4 rounded-sm px-3 py-1 text-sm font-semibold">y {missing} más</p>}
    </>
  );
}

function PlacedWalker({ walker, floorWidth, flies, raised, says }: { walker: Walker; floorWidth: number; flies: boolean; raised: boolean; says: string | undefined }) {
  const { name, pose, to, startedAt, endsAt, facing, leaving } = walker;
  const [pokes, setPokes] = useState(0);
  const jumps = walker.jumps + pokes;
  return (
    <div
      className="walker"
      // Si lo frenan a mitad de camino, la transición corta tapa lo poco que se separó el dibujo de la cuenta.
      style={{ width: SPACING, transform: `translateX(${to - SPACING / 2}px)`, transition: `transform ${pose === "walk" ? endsAt - startedAt : 200}ms linear` }}
    >
      <div className={cn(leaving && "walker-leaves", pose === "arrive" && "walker-arrives")}>
        <div className={cn("walker-body", flies && "walker-flies")}>
          {says && (
            <div className={cn("bubble-place", raised && "bubble-raised", to < HALF_BUBBLE && "bubble-from-left", to > floorWidth - HALF_BUBBLE && "bubble-from-right")}>
              <span className="bubble">{says}</span>
            </div>
          )}
          {flies && <span className="walker-creative">en creativo</span>}
          <span className="walker-name">{name}</span>
          <button
            type="button"
            aria-label={`Hacer saltar a ${name}`}
            // Dos animaciones iguales que se turnan: si no, el segundo salto no arranca.
            className={cn("walker-button", jumps > 0 && (jumps % 2 ? "hop-odd" : "hop-even"))}
            onClick={() => setPokes((count) => count + 1)}
          >
            <WalkerDrawing name={name} pose={pose} facing={facing} />
          </button>
        </div>
      </div>
    </div>
  );
}
