import type { ServerProblem, ServerState as State, ServerStatus } from "../../agent/minecraft-server.ts";
import { useLive } from "@/hooks/use-live";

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

function crashNotice({ state, crashedAt }: ServerStatus) {
  if (crashedAt === null) return null;
  if (state === "running") return "Se cayó y volvió a prender.";
  return state === "starting" ? "Se cayó y está volviendo a prender." : "Se cayó y no pudo volver a prender.";
}

export function ServerState({ initial }: { initial: ServerStatus | null }) {
  const status = useLive().snapshot?.status ?? initial;
  if (!status) return null;
  const crash = crashNotice(status);
  return (
    <div className="p-4 md:p-8">
      <h1 className="font-display text-5xl font-semibold">{TITLES[status.state]}</h1>
      {status.problem && <p className="mt-2">{PROBLEMS[status.problem]}</p>}
      {crash && <p className="mt-2">{crash}</p>}
      <p className="text-muted-foreground mt-2">
        {status.playersOnline} de {status.maxPlayers} jugadores, {status.version}
      </p>
    </div>
  );
}
