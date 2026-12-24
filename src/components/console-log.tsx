import { Component, createRef, memo } from "react";
import type { ConsoleLine, ConsoleLineKind } from "../../agent/minecraft-server.ts";
import { lineText } from "@/lib/console";
import { cn } from "@/lib/utils";

/** Cada tipo se distingue por el color y también por una marca escrita, para quien no ve bien los colores. */
const LINE_STYLE: Record<ConsoleLineKind, { mark: string; color: string }> = {
  chat: { mark: "chat", color: "text-line-chat" },
  join: { mark: "entró", color: "text-line-player" },
  leave: { mark: "salió", color: "text-line-player" },
  warning: { mark: "aviso", color: "text-line-warning" },
  command: { mark: "comando", color: "text-line-command" },
  rcon: { mark: "rcon", color: "text-log-faint" },
  info: { mark: "info", color: "text-line-info" },
};

/** A esta distancia del final, o menos, se considera que está leyendo lo último. */
const NEAR_BOTTOM_PX = 8;

const DAY = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "numeric" });
const TIME = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** La hora local con segundos, y el día si no es de hoy. */
function formatClock(at: number): string {
  const day = DAY.format(at);
  return day === DAY.format(Date.now()) ? TIME.format(at) : `${day} ${TIME.format(at)}`;
}

/** Las líneas no cambian: cuando llega una nueva, las demás no se vuelven a dibujar. */
const Line = memo(function Line({ line }: { line: ConsoleLine }) {
  const { mark, color } = LINE_STYLE[line.kind];
  return (
    <li data-id={line.id} data-kind={line.kind} className={cn("flex gap-3 py-0.5", color)}>
      <time dateTime={new Date(line.at).toISOString()} className="text-log-faint shrink-0 tabular-nums">{formatClock(line.at)}</time>
      <span data-mark className="w-[7ch] shrink-0">{mark}</span>
      <span className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">{lineText(line)}</span>
    </li>
  );
});

interface Props {
  /** Las que se ven, de la más vieja a la más nueva. */
  lines: ConsoleLine[];
  /** Cambia con el filtro y la búsqueda: al cambiar, se vuelve a lo último. */
  view: string;
  /** Qué decir si no se ve ninguna línea. */
  empty: string;
}

interface State {
  /** La última línea que había cuando se subió a leer. null mientras se sigue lo último. */
  seenId: number | null;
}

/** Una línea que se ve, y dónde está respecto de lo que se ve de la lista. */
interface Anchor {
  id: string;
  top: number;
}

/** Cómo estaba la lista justo antes de cambiar: si se veía lo último, o qué líneas se veían. */
type Before = { atBottom: true } | { atBottom: false; anchors: Anchor[] };

/**
 * El registro, que se desplaza solo para mostrar lo que llega, salvo que se haya subido a leer.
 * Es una clase porque hace falta medir justo antes de que cambie la lista (`getSnapshotBeforeUpdate`):
 * si se mide después, un desplazamiento que todavía no avisó se pierde.
 */
export class ConsoleLog extends Component<Props, State> {
  state: State = { seenId: null };
  readonly #box = createRef<HTMLDivElement>();
  #resized: ResizeObserver | undefined;

  componentDidMount() {
    this.#toBottom();
    // Si cambia el tamaño (la ventana, o el teclado del celular), lo último tiene que seguir a la vista.
    this.#resized = new ResizeObserver(() => {
      if (this.state.seenId === null) this.#toBottom();
    });
    this.#resized.observe(this.#box.current!);
  }

  componentWillUnmount() {
    this.#resized?.disconnect();
  }

  getSnapshotBeforeUpdate(): Before {
    const box = this.#box.current!;
    if (this.#isAtBottom()) return { atBottom: true };
    return { atBottom: false, anchors: linesInView(box) };
  }

  componentDidUpdate(previous: Props, _: State, before: Before) {
    const box = this.#box.current!;
    if (previous.view !== this.props.view || before.atBottom) return this.#toBottom();
    // Si se fueron líneas de arriba por el límite, lo que se estaba leyendo queda en el mismo lugar.
    // Se toma la primera que se veía y sigue estando: la de más arriba puede haber sido una de las que se fueron.
    for (const { id, top } of before.anchors) {
      const line = box.querySelector<HTMLElement>(`[data-id="${id}"]`);
      if (!line) continue;
      box.scrollTop += offsetIn(box, line) - top;
      break;
    }
    if (this.state.seenId === null) this.setState({ seenId: previous.lines.at(-1)?.id ?? 0 });
  }

  #isAtBottom() {
    const box = this.#box.current!;
    return box.scrollHeight - box.scrollTop - box.clientHeight <= NEAR_BOTTOM_PX;
  }

  #toBottom = () => {
    const box = this.#box.current!;
    box.scrollTop = box.scrollHeight;
    if (this.state.seenId !== null) this.setState({ seenId: null });
  };

  /** El botón desaparece al apretarlo: el foco pasa al registro, para no volver al principio de la página. */
  #showLatest = () => {
    this.#toBottom();
    this.#box.current!.focus();
  };

  #onScroll = () => {
    if (this.#isAtBottom()) {
      if (this.state.seenId !== null) this.setState({ seenId: null });
    } else if (this.state.seenId === null) {
      this.setState({ seenId: this.props.lines.at(-1)?.id ?? 0 });
    }
  };

  render() {
    const { lines, empty } = this.props;
    const { seenId } = this.state;
    const fresh = seenId === null ? 0 : lines.length - lines.findLastIndex(({ id }) => id <= seenId) - 1;
    return (
      <div className="relative">
        <div
          ref={this.#box}
          onScroll={this.#onScroll}
          role="region"
          aria-label="Líneas del registro"
          tabIndex={0}
          className="relative h-[65dvh] min-h-80 overflow-y-auto rounded-md bg-log px-4 py-3 font-mono text-sm [overflow-anchor:none]"
        >
          <ol>
            {lines.map((line) => (
              <Line key={line.id} line={line} />
            ))}
          </ol>
          {/* Se anuncia cuando aparece; las líneas que llegan, no. */}
          <p role="status" className="text-muted-foreground font-sans text-base">{lines.length === 0 && empty}</p>
        </div>
        {fresh > 0 && (
          <button
            type="button"
            onClick={this.#showLatest}
            className="bg-primary text-primary-foreground absolute bottom-4 left-1/2 min-h-11 -translate-x-1/2 rounded-md px-4 font-semibold shadow-lg"
          >
            {fresh === 1 ? "1 línea nueva" : `${fresh} líneas nuevas`} <span aria-hidden="true">↓</span>
          </button>
        )}
      </div>
    );
  }
}

/** Dónde está una línea respecto de lo que se ve de la lista. */
function offsetIn(box: HTMLElement, element: HTMLElement): number {
  return element.getBoundingClientRect().top - box.getBoundingClientRect().top;
}

/** Las líneas que se ven, aunque sea en parte, de arriba para abajo. La primera se busca por mitades: puede haber cientos. */
function linesInView(box: HTMLElement): Anchor[] {
  const items = box.querySelector("ol")!.children;
  const { top, bottom } = box.getBoundingClientRect();
  let low = 0;
  let high = items.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (items[middle]!.getBoundingClientRect().bottom > top) high = middle;
    else low = middle + 1;
  }
  const visible: Anchor[] = [];
  for (let i = low; i < items.length; i++) {
    const item = items[i] as HTMLElement;
    if (item.getBoundingClientRect().top >= bottom) break;
    visible.push({ id: item.dataset.id!, top: offsetIn(box, item) });
  }
  return visible;
}
