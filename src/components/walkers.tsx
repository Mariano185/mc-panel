import { useRef, useState } from "react";
import type { ConsoleLine } from "../../agent/minecraft-server.ts";
import { useWalk } from "@/hooks/use-walk";
import { capacity, SPACING, type Walker } from "@/lib/walk";
import { cn } from "@/lib/utils";
import "../styles/walkers.css";

const BUBBLE_MS = 5000;
/** La mitad del ancho máximo de `.bubble`: más cerca del borde que eso, se corre para no quedar cortado. */
const HALF_BUBBLE = 115;

const HAIR = ["#3b2616", "#8a3f22", "#1f1a17", "#c9a14a", "#5b5b63", "#6b2f4a"];
const SKIN = ["#d9a77c", "#b98a63", "#8a5a3c", "#efc6a0"];

/** Los colores salen del nombre, así cada jugador se ve siempre igual. */
function colorsOf(name: string) {
  let hash = 0;
  for (const letter of name) hash = (hash * 31 + letter.codePointAt(0)!) >>> 0;
  // Mezcla los bits, para que dos nombres parecidos no queden casi del mismo color.
  hash = Math.imul(hash ^ (hash >>> 15), 0x9e3779b1) >>> 0;
  hash = (hash ^ (hash >>> 13)) >>> 0;
  return { shirt: `hsl(${hash % 360} 45% 52%)`, hair: HAIR[(hash >>> 9) % HAIR.length], skin: SKIN[(hash >>> 13) % SKIN.length] };
}

/** Lo último que dijo cada uno, si fue recién. */
function recentChat(lines: ConsoleLine[], now: number) {
  const recent = new Map<string, string>();
  for (const { kind, player, text, at } of lines.slice(-50)) if (kind === "chat" && player && now - at < BUBBLE_MS) recent.set(player, text);
  return recent;
}

/** Los conectados, caminando por el paisaje. `now` es la hora del agente. */
export function Walkers({ players, lines, now }: { players: string[]; lines: ConsoleLine[]; now: number }) {
  const floor = useRef<HTMLDivElement>(null);
  const chat = recentChat(lines, now);
  const { width, walkers } = useWalk(floor, players, [...chat.keys()]);
  // Hasta que se mide el piso no se sabe cuántos entran.
  const missing = width === 0 ? 0 : players.length - capacity(width);
  return (
    <>
      <div ref={floor} className="walkers">
        {walkers.map((walker, i) => (
          <PlacedWalker key={walker.name} walker={walker} floorWidth={width} raised={i % 2 === 1} says={walker.leaving ? undefined : chat.get(walker.name)} />
        ))}
      </div>
      {missing > 0 && <p className="bg-background text-foreground absolute right-4 bottom-4 rounded-sm px-3 py-1 text-sm font-semibold">y {missing} más</p>}
    </>
  );
}

function PlacedWalker({ walker, floorWidth, raised, says }: { walker: Walker; floorWidth: number; raised: boolean; says: string | undefined }) {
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
        {says && (
          <div className={cn("bubble-place", raised && "bubble-raised", to < HALF_BUBBLE && "bubble-from-left", to > floorWidth - HALF_BUBBLE && "bubble-from-right")}>
            <span className="bubble">{says}</span>
          </div>
        )}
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
  );
}

function WalkerDrawing({ name, pose, facing }: { name: string; pose: Walker["pose"]; facing: 1 | -1 }) {
  const { shirt, hair, skin } = colorsOf(name);
  const svg = { width: 32, height: 64, viewBox: "0 0 16 32", shapeRendering: "crispEdges", overflow: "visible", "aria-hidden": true } as const;
  if (pose === "walk") {
    return (
      <svg {...svg} className="figure walking" style={{ transform: `scaleX(${facing})` }}>
        <g className="bob">
          <g className="limb">
            <path fill={shirt} d="M6 8h4v8h-4z" />
            <path fill="#000000" fillOpacity=".3" d="M6 8h4v8h-4z" />
            <path fill={skin} d="M6 16h4v4h-4z" />
          </g>
          <path className="limb limb-back" fill="#2f3d53" d="M6 20h4v12h-4z" />
          <path className="limb" fill="#3a4a63" d="M6 20h4v12h-4z" />
          <path fill={shirt} d="M6 8h4v12h-4z" />
          <path fill={skin} d="M4 0h8v8h-8z" />
          <path fill={hair} d="M4 0h8v3h-5v3h-3z" />
          <path fill="#2a2018" d="M10 4h1.5v1.5h-1.5z" />
          <g className="limb limb-back">
            <path fill={shirt} d="M6 8h4v8h-4z" />
            <path fill="#000000" fillOpacity=".14" d="M6 8h4v8h-4z" />
            <path fill={skin} d="M6 16h4v4h-4z" />
          </g>
        </g>
      </svg>
    );
  }
  return (
    <svg {...svg} className="figure">
      <path fill="#3a4a63" d="M4 20h8v12h-8z" />
      <path fill="#2f3d53" d="M8 20h4v12h-4z" />
      <g className="breathe">
        <path fill={shirt} d="M4 8h8v12h-8zM0 8h4v8h-4z" />
        <path fill={skin} d="M0 16h4v4h-4zM4 0h8v8h-8z" />
        <g className={cn("arm", pose === "wave" && "waving")}>
          <path fill={shirt} d="M12 8h4v8h-4z" />
          <path fill="#000000" fillOpacity=".16" d="M12 8h4v8h-4z" />
          <path fill={skin} d="M12 16h4v4h-4z" />
        </g>
        <path fill={hair} d="M4 0h8v3h-8z" />
        <path className="eyes" fill="#2a2018" d="M5 4h2v1.5h-2zM9 4h2v1.5h-2z" />
        <path fill="#a8704e" d="M7 6h2v1h-2z" />
      </g>
    </svg>
  );
}
