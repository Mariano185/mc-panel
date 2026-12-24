import { type RefObject, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { advance, resize, startWalk, type Walk } from "@/lib/walk";

const ADVANCE_MS = 250;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribeToMotion(listener: () => void) {
  const query = matchMedia(REDUCED_MOTION);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
const useReducedMotion = () => useSyncExternalStore(subscribeToMotion, () => matchMedia(REDUCED_MOTION).matches, () => true);

/** Hace caminar a los jugadores por el ancho de `floor`. Con movimiento reducido los deja quietos, en su lugar. */
export function useWalk(floor: RefObject<HTMLElement | null>, players: string[], talking: string[]): Walk {
  const [walk, setWalk] = useState(() => startWalk(0));
  const still = useReducedMotion();
  const latest = useRef({ players, talking });
  useEffect(() => void (latest.current = { players, talking }));

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width } = entry!.contentRect;
      setWalk((previous) => (previous.width === 0 ? startWalk(width, latest.current.players) : resize(previous, width, performance.now())));
    });
    observer.observe(floor.current!);
    return () => observer.disconnect();
  }, [floor]);

  useEffect(() => {
    if (still) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const step = () => {
      const now = performance.now();
      setWalk((previous) => (previous.width === 0 ? previous : advance(previous, { now, ...latest.current, random: Math.random })));
    };
    // Con la pestaña oculta nadie empieza a caminar de nuevo.
    const resume = () => {
      clearInterval(timer);
      if (!document.hidden) timer = setInterval(step, ADVANCE_MS);
    };
    resume();
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      setWalk((previous) => startWalk(previous.width, latest.current.players));
    };
  }, [still]);

  // `players` es otra lista en cada dibujo: se compara por su texto. Los nombres no llevan espacios.
  const names = players.join(" ");
  const seated = useMemo(() => startWalk(walk.width, names ? names.split(" ") : []), [walk.width, names]);
  return still ? seated : walk;
}
