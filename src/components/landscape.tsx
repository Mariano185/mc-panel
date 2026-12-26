import type { ComponentProps, ReactNode } from "react";
import type { ServerState } from "../../agent/minecraft-server.ts";
import { cn } from "@/lib/utils";
import "../styles/landscape.css";

interface Palette {
  far: string; grass: string; dirt: string; leaf: string; trunk: string; wall: string; roof: string; window: string; yellow: string; pink: string;
}

export const DAY: Palette = {
  far: "#8dbfa8", grass: "#6fa83f", dirt: "#80593a", leaf: "#4f8a3a", trunk: "#5f4329", wall: "#c9a877", roof: "#8a4b34", window: "#fff2b8", yellow: "#f4d35e", pink: "#e8708a",
};
const NIGHT: Palette = {
  far: "#2c3a52", grass: "#3d5a3a", dirt: "#3e3029", leaf: "#2a4632", trunk: "#2e241c", wall: "#4d4a4c", roof: "#3a2a2c", window: "#262b3a", yellow: "#8c8152", pink: "#7d4a5c",
};

const WINDOWS = "M1580 220h20v20h-20zM1660 220h20v20h-20z";

/**
 * Algo que se mueve o aparece solo. Va en su propio SVG para que el navegador mueva la capa sin volver a pintar el resto.
 * `at` es dónde va, como clases de Tailwind (`left-[0px] top-[160px]`): la política de contenido no deja usar `style` en el HTML.
 */
function Sprite({ at, width, height, className, ...props }: ComponentProps<"svg"> & { at: string; width: number; height: number }) {
  const [x, y] = [...at.matchAll(/\[(-?\d+)px\]/g)].map(([, pixels]) => pixels);
  if (y === undefined) throw new Error(`A "${at}" le falta un lugar en píxeles.`);
  return (
    <svg
      width={width}
      height={height}
      viewBox={`${x} ${y} ${width} ${height}`}
      shapeRendering="crispEdges"
      overflow="visible"
      className={cn(at, className)}
      {...props}
    />
  );
}

/** `at` y `sway` son clases de Tailwind: dónde va y cuándo empieza a mecerse. */
function Tree({ at, palette, sway }: { at: string; palette: Palette; sway?: string }) {
  return (
    <div className={cn("absolute", at)}>
      <svg className="tree left-0 top-0" width={100} height={120} viewBox="0 0 100 120" shapeRendering="crispEdges">
        <path fill={palette.trunk} d="M40 60h20v60h-20z" />
      </svg>
      <svg className={cn("sway left-0 top-0", sway)} width={100} height={60} viewBox="0 0 100 60" shapeRendering="crispEdges" overflow="visible">
        <path fill={palette.leaf} d="M0 20h20v-20h60v20h20v40h-100z" />
      </svg>
    </div>
  );
}

/** Todo lo que está apoyado en el suelo. Se dibuja dos veces, de día y de noche, y una tapa a la otra. */
function Scenery({ palette, className }: { palette: Palette; className?: string }) {
  return (
    <div className={cn("layer", className)}>
      <Sprite at="left-[0px] top-[160px]" width={2400} height={180}>
        <path fill={palette.far} d="M-2000 220H200V200H400V180H620V200H780V220H900V200H1040V180H1140V160H1300V180H1420V200H1560V220H1700V200H1840V180H2060V200H2240V220H4400V340H-2000Z" />
      </Sprite>
      <Tree at="left-[560px] top-[160px]" palette={palette} sway="[animation-delay:-1.2s]!" />
      <Tree at="left-[800px] top-[160px]" palette={palette} />
      <Tree at="left-[1370px] top-[160px]" palette={palette} sway="[animation-delay:-1.8s]!" />
      <Tree at="left-[1860px] top-[160px]" palette={palette} sway="[animation-delay:-0.6s]!" />
      <Sprite className="house" at="left-[1540px] top-[120px]" width={180} height={160}>
        <path fill={palette.trunk} d="M1650 120h20v24h-20z" />
        <path fill={palette.wall} d="M1560 200h140v80h-140z" />
        <path fill={palette.roof} d="M1540 180h20v-20h20v-20h100v20h20v20h20v20h-180z" />
        <path fill={palette.window} d={WINDOWS} />
        <path fill={palette.trunk} d="M1620 230h20v50h-20z" />
      </Sprite>
      <Sprite at="left-[0px] top-[260px]" width={2400} height={80}>
        <path fill={palette.grass} d="M-2000 260H200V280H2200V260H4400V340H-2000Z" />
        <path fill={palette.dirt} d="M-2000 280H200V300H2200V280H4400V340H-2000Z" />
        <path fill="#000000" fillOpacity=".13" d="M420 320h20v10h-20zM620 310h20v10h-20zM820 310h20v10h-20zM960 320h20v10h-20zM1100 310h20v10h-20zM1260 320h20v10h-20zM1400 310h20v10h-20zM1560 310h20v10h-20zM1700 320h20v10h-20zM1900 310h20v10h-20z" />
        <path fill={palette.leaf} d="M700 272h4v8h-4zM986 272h4v8h-4zM1234 272h4v8h-4zM1506 272h4v8h-4z" />
      </Sprite>
      <Sprite className="flowers sway" at="left-[698px] top-[266px]" width={542} height={6}>
        <path fill={palette.yellow} d="M698 266h8v6h-8zM1232 266h8v6h-8z" />
      </Sprite>
      <Sprite className="flowers sway [animation-delay:-1s]!" at="left-[984px] top-[266px]" width={528} height={6}>
        <path fill={palette.pink} d="M984 266h8v6h-8zM1504 266h8v6h-8z" />
      </Sprite>
    </div>
  );
}

function Stars({ className, d }: { className?: string; d: string }) {
  return (
    <Sprite className={className} at="left-[0px] top-[-560px]" width={2400} height={700}>
      <path fill="#aeb8d6" d={d} />
    </Sprite>
  );
}

/** `drift` son clases de Tailwind: a qué ritmo cruza el cielo, y dónde se queda si no hay movimiento. */
function Cloud({ at, drift, d }: { at: string; drift: string; d: string }) {
  return (
    <Sprite className={cn("cloud", drift)} at={at} width={240} height={40}>
      <path fill="#ffffff" d={d} />
    </Sprite>
  );
}

/** Un chanchito suelto que va y viene. No es de nadie. */
function Pig() {
  return (
    <div className="pig">
      <svg className="pig-body" width="56" height="40" viewBox="0 0 28 20" shapeRendering="crispEdges" overflow="visible">
        <path className="leg leg-back" fill="#c98383" d="M9 13h3v7h-3z" />
        <path className="leg" fill="#c98383" d="M17 13h3v7h-3z" />
        <path fill="#eba6a6" d="M4 5h16v9h-16z" />
        <path fill="#d98f8f" d="M2 6h2v2h-2z" />
        <path className="leg" fill="#d98f8f" d="M5 13h3v7h-3z" />
        <path className="leg leg-back" fill="#d98f8f" d="M14 13h3v7h-3z" />
        <path fill="#f2b5b5" d="M18 2h8v8h-8z" />
        <path fill="#c97a7a" d="M25 5h3v3h-3z" />
        <path className="pig-eye" fill="#2a2018" d="M22 4h1.5v2h-1.5z" />
      </svg>
    </div>
  );
}

/**
 * El paisaje de bloques. El cielo cuenta el estado del server: cómo se ve cada uno está en `landscape.css`.
 * El dibujo es decorativo, así que lo que cuenta va siempre escrito también, en `children`.
 */
export function Landscape({ state, className, children }: { state: ServerState; className?: string; children?: ReactNode }) {
  return (
    <div className={cn("landscape", className)} data-state={state}>
      <div aria-hidden="true">
        {["day", "dawn", "dusk", "night", "storm"].map((sky) => (
          <div key={sky} className={`sky sky-${sky}`} />
        ))}
        <div className="stage">
          <div className="layer stars">
            <Stars className="twinkle" d="M660 30h5v5h-5zM940 70h5v5h-5zM1180 20h5v5h-5zM1390 90h5v5h-5zM1700 40h5v5h-5zM780 -60h5v5h-5zM1010 -210h5v5h-5zM1420 -150h5v5h-5zM1790 -320h5v5h-5zM420 -120h5v5h-5zM2040 -80h5v5h-5zM1240 -400h5v5h-5z" />
            <Stars d="M760 90h5v5h-5zM1060 40h5v5h-5zM1290 60h5v5h-5zM1560 10h5v5h-5zM1640 90h5v5h-5zM640 -330h5v5h-5zM900 -410h5v5h-5zM1160 -90h5v5h-5zM1540 -300h5v5h-5zM1860 -190h5v5h-5zM700 -200h5v5h-5zM1600 -70h5v5h-5zM360 -260h5v5h-5zM2100 -240h5v5h-5z" />
          </div>
          <Sprite className="orb sun" at="left-[1400px] top-[20px]" width={60} height={60}>
            <path fill="#ffe07a" d="M1400 20h60v60h-60z" />
            <path fill="#fff0b3" d="M1410 30h40v40h-40z" />
          </Sprite>
          <Sprite className="orb moon" at="left-[1400px] top-[20px]" width={60} height={60}>
            <path fill="#e8ecf4" d="M1400 20h60v60h-60z" />
            <path fill="#c9d0e0" d="M1415 35h15v15h-15zM1440 55h12v12h-12z" />
          </Sprite>
          <div className="layer clouds">
            <Cloud at="left-[0px] top-[40px]" drift="[--rest:980px] [animation-duration:110s]! [animation-delay:-52s]!" d="M40 40h160v20h40v20h-240v-20h40z" />
            <Cloud at="left-[0px] top-[90px]" drift="[--rest:1230px] [animation-duration:140s]! [animation-delay:-96s]!" d="M40 90h100v20h60v20h-200v-20h40z" />
            <Cloud at="left-[0px] top-[0px]" drift="[--rest:640px] [animation-duration:90s]! [animation-delay:-28s]!" d="M40 0h90v20h40v20h-170v-20h40z" />
          </div>
          <div className="layer storm">
            <Sprite at="left-[900px] top-[0px]" width={900} height={110}>
              <path fill="#2b303b" d="M940 20h180v20h60v30h-280v-30h40zM1520 0h160v20h80v30h-300v-30h60z" />
              <path fill="#3a404d" d="M1240 40h140v20h60v30h-260v-30h60z" />
            </Sprite>
            <Sprite className="bolt" at="left-[1560px] top-[50px]" width={40} height={90}>
              <path fill="#ffd95e" d="M1575 50h20v30h-10v10h15v10h-10v10h-10v10h-10v10h-10v-20h5v-10h5v-20h5z" />
            </Sprite>
          </div>
          <Sprite className="layer-day bird" at="left-[0px] top-[0px]" width={64} height={32}>
            <path className="wing" fill="#f4fbff" d="M0 0h5v5h5v5h5v-5h5v-5h5v5h-5v5h-5v5h-5v-5h-5v-5h-5z" />
            <path className="wing [animation-delay:-.15s]!" fill="#f4fbff" d="M36 16h5v5h5v5h5v-5h5v-5h5v5h-5v5h-5v5h-5v-5h-5v-5h-5z" />
          </Sprite>
          <Scenery palette={DAY} />
          <Scenery palette={NIGHT} className="scenery-night" />
          <div className="layer lights">
            <Sprite at="left-[1580px] top-[220px]" width={100} height={20}>
              <path fill="#ffd98a" d={WINDOWS} />
            </Sprite>
          </div>
          <div className="layer layer-day">
            {["", "[animation-delay:-1.5s]!", "[animation-delay:-3s]!"].map((delay) => (
              <Sprite key={delay} className={cn("smoke", delay)} at="left-[1654px] top-[106px]" width={12} height={12}>
                <path fill="#ffffff" d="M1654 106h12v12h-12z" />
              </Sprite>
            ))}
          </div>
          <Sprite className="sign" at="left-[1472px] top-[206px]" width={64} height={74}>
            <path fill="#5f4329" d="M1498 250h12v30h-12zM1472 206h64v48h-64z" />
            <path fill="#c9a877" d="M1476 210h56v40h-56z" />
            <path fill="#a93420" d="M1500 214h8v20h-8zM1500 238h8v8h-8z" />
          </Sprite>
          <Pig />
        </div>
      </div>
      {children}
    </div>
  );
}
