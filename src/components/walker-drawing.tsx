import type { Walker } from "@/lib/walk";
import { cn } from "@/lib/utils";
import "../styles/walkers.css";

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

/**
 * Lo que puede estar haciendo: lo del paisaje del Inicio, y saludar con la mano en alto o dormir,
 * que son del detalle de un jugador.
 */
export type Pose = Walker["pose"] | "greet" | "sleep";

/** La cabeza, en el lugar que ocupa en el dibujo entero. Con los ojos abiertos, pestañea. */
function Head({ name, eyes }: { name: string; eyes: "blinking" | "open" | "closed" }) {
  const { hair, skin } = colorsOf(name);
  return (
    <>
      <path fill={skin} d="M4 0h8v8h-8z" />
      <path fill={hair} d="M4 0h8v3h-8z" />
      {eyes === "closed" ? (
        <path fill="#6b4630" d="M5 5h2v.75h-2zM9 5h2v.75h-2z" />
      ) : (
        <path className={eyes === "blinking" ? "eyes" : undefined} fill="#2a2018" d="M5 4h2v1.5h-2zM9 4h2v1.5h-2z" />
      )}
      <path fill="#a8704e" d="M7 6h2v1h-2z" />
    </>
  );
}

/** Un muñequito. `scale` es cuántos píxeles mide cada punto del dibujo. */
export function WalkerDrawing({ name, pose, facing = 1, scale = 2 }: { name: string; pose: Pose; facing?: 1 | -1; scale?: number }) {
  const { shirt, hair, skin } = colorsOf(name);
  const svg = { width: 16 * scale, height: 32 * scale, viewBox: "0 0 16 32", shapeRendering: "crispEdges", overflow: "visible", "aria-hidden": true, "data-pose": pose } as const;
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
      <g className={pose === "sleep" ? "breathe-slow" : "breathe"}>
        <path fill={shirt} d="M4 8h8v12h-8zM0 8h4v8h-4z" />
        <path fill={skin} d="M0 16h4v4h-4z" />
        <g className={cn("arm", pose === "wave" && "waving", pose === "greet" && "greeting")}>
          <path fill={shirt} d="M12 8h4v8h-4z" />
          <path fill="#000000" fillOpacity=".16" d="M12 8h4v8h-4z" />
          <path fill={skin} d="M12 16h4v4h-4z" />
        </g>
        <Head name={name} eyes={pose === "sleep" ? "closed" : "blinking"} />
      </g>
    </svg>
  );
}

/** Solo la cara, para las listas. No pestañea: fuera del paisaje nada se mueve solo. */
export function WalkerFace({ name, size = 24 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="4 0 8 8" shapeRendering="crispEdges" aria-hidden="true" className="shrink-0">
      <Head name={name} eyes="open" />
    </svg>
  );
}
