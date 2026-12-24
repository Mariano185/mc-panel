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
};

const NOTES: Record<State, (status: ServerStatus) => string> = {
  running: ({ version }) => version,
  stopped: () => "Nadie puede entrar hasta que lo prendas",
  starting: () => "Tarda alrededor de un minuto",
  stopping: () => "Puede tardar hasta 3 minutos",
  problem: ({ problem }) => (problem ? PROBLEMS[problem] : ""),
};

function crashNotice({ state, crashedAt }: ServerStatus) {
  if (crashedAt === null) return null;
  if (state === "running") return "Se cayó y volvió a prender.";
  return state === "starting" ? "Se cayó y está volviendo a prender." : "Se cayó y no pudo volver a prender.";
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
