import { type RefObject, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { advance, startWalk, type Walk } from "@/lib/walk";

const ADVANCE_MS = 250;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribeToMotion(listener: () => void) {
  const query = matchMedia(REDUCED_MOTION);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
const useReducedMotion = () => useSyncExternalStore(subscribeToMotion, () => matchMedia(REDUCED_MOTION).matches, () => true);

/** Hace caminar a los jugadores por el ancho de `floor`. Con movimiento reducido los deja quietos, en su lugar. */
export function useWalk(floor: RefObject<HTMLElement | null>, players: string[]): Walk {
  const [walk, setWalk] = useState(() => startWalk(0));
  const still = useReducedMotion();
  const latest = useRef(players);
  useEffect(() => void (latest.current = players));

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const width = entry!.contentRect.width;
      setWalk((previous) => (previous.width === width ? previous : startWalk(width, previous)));
    });
    observer.observe(floor.current!);
    return () => observer.disconnect();
  }, [floor]);

  useEffect(() => {
    if (still) return;
    // Este reloj se detiene con la pestaña oculta: al volver, siguen desde donde estaban.
    let now = 0;
    let last = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    const step = () => {
      now += performance.now() - last;
      last = performance.now();
      setWalk((previous) => advance(previous, { now, players: latest.current, random: Math.random }));
    };
    const resume = () => {
      clearInterval(timer);
      last = performance.now();
      if (!document.hidden) timer = setInterval(step, ADVANCE_MS);
    };
    resume();
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      setWalk((previous) => startWalk(previous.width));
    };
  }, [still]);

  const names = players.join();
  const seated = useMemo(() => advance(startWalk(walk.width), { now: 0, players: names ? names.split(",") : [], random: Math.random }), [walk.width, names]);
  return still ? seated : walk;
}
