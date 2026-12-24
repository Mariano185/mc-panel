import { useLayoutEffect, useRef } from "react";
import type { Activity } from "../../agent/minecraft-server.ts";
import { useHydrated } from "@/hooks/use-hydrated";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { describeActivity } from "@/lib/activity";
import { formatMoment } from "@/lib/format";

const SHOWN = 10;

/** Lo último que pasó, con lo más nuevo arriba. `now` es la hora del agente. */
export function RecentActivity({ activity, now }: { activity: Activity[]; now: number }) {
  const entries = describeActivity(activity).slice(0, SHOWN);
  const list = useSlideDown(entries[0]?.id);
  const hydrated = useHydrated();
  return (
    <section aria-labelledby="recent-activity">
      <h2 id="recent-activity" className="mb-2 text-xl font-semibold">Lo último que pasó</h2>
      {entries.length === 0 && <p className="text-muted-foreground">Todavía no pasó nada.</p>}
      <div className="overflow-hidden">
        <ol ref={list} className="relative">
          {entries.map(({ id, at, text }) => (
            <li key={id} data-id={id} className="flex min-h-10 items-center gap-4">
              <time dateTime={new Date(at).toISOString()} className="text-muted-foreground w-24 shrink-0 tabular-nums">{hydrated && formatMoment(at, now)}</time> <span>{text}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Cuando entra algo nuevo arriba, el resto baja de a poco en vez de correrse de golpe. */
function useSlideDown(newest: number | undefined) {
  const list = useRef<HTMLOListElement>(null);
  const previous = useRef(newest);
  const still = useReducedMotion();
  useLayoutEffect(() => {
    const element = list.current!;
    const pushed = element.querySelector<HTMLElement>(`[data-id="${previous.current}"]`)?.offsetTop ?? 0;
    previous.current = newest;
    if (still || pushed === 0) return;
    // Si todavía estaba bajando por lo anterior, sigue desde donde se lo ve.
    const current = new DOMMatrix(getComputedStyle(element).transform).m42;
    element.animate({ transform: [`translateY(${current - pushed}px)`, "none"] }, { duration: 300, easing: "ease-out" });
  }, [newest, still]);
  return list;
}
