import type { ReactElement } from "react";
import { type ServerProblem, type ServerStatus, SHUTDOWN_NOTICE_SECONDS } from "../../agent/minecraft-server.ts";
import { useAction } from "@/hooks/use-action";
import { useHydrated } from "@/hooks/use-hydrated";
import { useKeptFocus } from "@/hooks/use-kept-focus";
import { BlockButton } from "./ui/block-button";
import { ConfirmDialog, openerProps } from "./ui/confirm-dialog";

type PowerAction = "start" | "restart" | "stop";

/** Cómo se sale de cada problema. */
const WAYS_OUT: Record<ServerProblem, PowerAction[]> = {
  start_failed: ["start"],
  stop_stuck: ["stop"],
  stop_forced: ["start"],
  not_responding: ["restart", "stop"],
  docker_silent: [],
};

/** Los botones que tienen sentido ahora. Mientras algo está en marcha, ninguno. */
function available({ state, problem, shutdown }: ServerStatus): PowerAction[] {
  if (shutdown) return [];
  if (state === "running") return ["restart", "stop"];
  if (state === "stopped") return ["start"];
  return problem ? WAYS_OUT[problem] : [];
}

function consequence(players: number, verb: "apaga" | "reinicia") {
  if (players === 0) return `No hay nadie jugando: se ${verb} en el momento.`;
  const notice = `en el chat y a los ${SHUTDOWN_NOTICE_SECONDS} segundos se ${verb}.`;
  return players === 1 ? `Hay 1 jugador conectado. Se le avisa ${notice}` : `Hay ${players} jugadores conectados. Se les avisa ${notice}`;
}

/** Prender, apagar y reiniciar. Lo que se ve sale de lo que informa el agente, no de lo que se apretó. */
export function PowerControls({ status }: { status: ServerStatus }) {
  const { state, since, shutdown, playersOnline } = status;
  const moment = `${state} ${since} ${shutdown?.at}`;
  const { send, busy, error } = useAction(moment);
  const group = useKeptFocus<HTMLDivElement>(moment);
  // La página llega armada desde el panel: hasta que React se engancha, un clic o una tecla no harían nada.
  const hydrated = useHydrated();
  const unavailable = busy || !hydrated;
  const opener = openerProps(unavailable);
  const buttons: Record<PowerAction, ReactElement> = {
    start: <BlockButton key="start" aria-disabled={unavailable} onClick={() => send("server.start", {})}>Prender</BlockButton>,
    restart: (
      <ConfirmDialog
        key="restart"
        trigger={<BlockButton variant="neutral" {...opener}>Reiniciar</BlockButton>}
        title="¿Reiniciar el server?"
        confirmLabel="Reiniciar"
        onConfirm={() => void send("server.restart", {})}
      >
        <p>{consequence(playersOnline, "reinicia")}</p>
        <p className="mt-2">Vuelve solo en alrededor de un minuto.</p>
      </ConfirmDialog>
    ),
    stop: (
      <ConfirmDialog
        key="stop"
        trigger={<BlockButton variant="destructive" {...opener}>Apagar</BlockButton>}
        title="¿Apagar el server?"
        confirmLabel="Apagar"
        onConfirm={() => void send("server.stop", {})}
      >
        <p>{consequence(playersOnline, "apaga")}</p>
        <p className="mt-2">Nadie va a poder entrar hasta que lo prendas.</p>
      </ConfirmDialog>
    ),
  };
  return (
    <div {...group} role="group" aria-label="Prender y apagar" className="flex outline-none max-w-sm flex-col gap-3 md:items-end">
      <div className="flex flex-wrap gap-2.5">{available(status).map((action) => buttons[action])}</div>
      <p role="alert" className={error ? "bg-destructive text-destructive-foreground rounded-sm px-4 py-2 font-medium" : undefined}>{error}</p>
    </div>
  );
}
