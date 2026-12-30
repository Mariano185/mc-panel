import type { ServerProblem, ServerState as State, ServerStatus } from "../../agent/minecraft-server.ts";
import { formatDuration } from "@/lib/format";
import { STATE_NAMES } from "@/lib/server-state";

const PROBLEMS: Record<ServerProblem, string> = {
  start_failed: "El server no logra arrancar.",
  stop_stuck: "El apagado no termina.",
  stop_forced: "El apagado no terminó y el sistema lo cortó. Puede faltar lo último que se jugó.",
  not_responding: "Está prendido, pero el juego no contesta.",
  docker_silent: "No se sabe cómo está el server: Docker no contesta.",
};

const MINUTE = 60 * 1000;
/** Para arriba: lo que se promete como máximo tiene que ser cierto. */
const wholeMinutes = (ms: number) => Math.ceil(ms / MINUTE) * MINUTE;

const NOTES: Record<State, (status: ServerStatus, managesPower: boolean) => string> = {
  running: ({ version }) => version ?? "",
  stopped: (_, managesPower) => (managesPower ? "Nadie puede entrar hasta que lo prendas" : "Nadie puede entrar"),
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

/** El estado del server en palabras: cuál es, desde cuándo y por qué. `managesPower` es si esta cuenta lo puede prender, y `now` la hora del agente. */
export function ServerState({ status, managesPower, now }: { status: ServerStatus; managesPower: boolean; now: number }) {
  const crash = crashNotice(status);
  const { shutdown } = status;
  const verb = shutdown?.restart ? "reinicia" : "apaga";
  const notice = shutdown?.announced ? "Ya se avisó en el chat." : "No se pudo avisar en el chat.";
  return (
    <div>
      <h1 aria-live="polite" className="font-display text-4xl leading-none font-semibold lg:text-5xl">
        {STATE_NAMES[status.state]}
      </h1>
      <p className="mt-2 font-medium lg:text-lg">
        Hace {formatDuration(now - status.since)}. {NOTES[status.state](status, managesPower)}
      </p>
      {/* Los segundos están a la vista; leído en voz alta, alcanza con decirlo una vez. */}
      <p role="status" className="sr-only">{shutdown && `El server se ${verb} en unos segundos. ${notice}`}</p>
      {shutdown && (
        <p role="timer" className="font-medium lg:text-lg">
          Se {verb} en {secondsLeft(shutdown.at, now)} s. {notice}
        </p>
      )}
      {crash && <p className="font-medium lg:text-lg">{crash}</p>}
    </div>
  );
}
