import type { ServerProblem, ServerState as State, ServerStatus } from "../../agent/minecraft-server.ts";
import { formatDuration } from "@/lib/format";

const TITLES: Record<State, string> = {
  running: "Prendido",
  stopped: "Apagado",
  starting: "Prendiendo…",
  stopping: "Guardando el mundo…",
  problem: "Con problemas",
};

const PROBLEMS: Record<ServerProblem, string> = {
  start_failed: "El server no logra arrancar.",
  stop_stuck: "El apagado no termina.",
  stop_forced: "El apagado no terminó y el sistema lo cortó. Puede faltar lo último que se jugó.",
  not_responding: "Está prendido, pero el juego no contesta.",
};

const MINUTE = 60 * 1000;
/** Para arriba: lo que se promete como máximo tiene que ser cierto. */
const wholeMinutes = (ms: number) => Math.ceil(ms / MINUTE) * MINUTE;

const NOTES: Record<State, (status: ServerStatus) => string> = {
  running: ({ version }) => version ?? "",
  stopped: ({ readOnly }) => (readOnly ? "Nadie puede entrar" : "Nadie puede entrar hasta que lo prendas"),
  starting: () => "Tarda alrededor de un minuto",
  stopping: ({ stopLimitMs }) => (stopLimitMs === null ? "Puede tardar unos minutos" : `Puede tardar hasta ${formatDuration(wholeMinutes(stopLimitMs))}`),
  problem: ({ problem }) => (problem ? PROBLEMS[problem] : ""),
};

function crashNotice({ state, problem, crashedAt }: ServerStatus) {
  if (crashedAt === null) return null;
  if (problem === "start_failed") return "Se cayó y no pudo volver a prender.";
  return state === "starting" ? "Se cayó y está volviendo a prender." : "Se cayó y volvió a prender.";
}

const secondsLeft = (at: number, now: number) => Math.max(0, Math.ceil((at - now) / 1000));

/** El estado del server en palabras: cuál es, desde cuándo y por qué. `now` es la hora del agente. */
export function ServerState({ status, now }: { status: ServerStatus; now: number }) {
  const crash = crashNotice(status);
  const { shutdown } = status;
  const verb = shutdown?.restart ? "reinicia" : "apaga";
  return (
    <div>
      <h1 aria-live="polite" className="font-display text-4xl leading-none font-semibold lg:text-5xl">
        {TITLES[status.state]}
      </h1>
      <p className="mt-2 font-medium lg:text-lg">
        Hace {formatDuration(now - status.since)}. {NOTES[status.state](status)}
      </p>
      {/* Los segundos están a la vista; leído en voz alta, alcanza con decirlo una vez. */}
      <p role="status" className="sr-only">{shutdown && `El server se ${verb} en unos segundos. Ya se avisó en el chat.`}</p>
      {shutdown && (
        <p role="timer" className="font-medium lg:text-lg">
          Se {verb} en {secondsLeft(shutdown.at, now)} s. Ya se avisó en el chat.
        </p>
      )}
      {crash && <p className="font-medium lg:text-lg">{crash}</p>}
    </div>
  );
}
