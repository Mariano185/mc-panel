import type { ReactElement } from "react";
import { SHUTDOWN_NOTICE_SECONDS, type ServerStatus } from "../../agent/minecraft-server.ts";
import { useAction } from "@/hooks/use-action";
import { BlockButton } from "./ui/block-button";
import { ConfirmDialog } from "./ui/confirm-dialog";

type PowerAction = "start" | "restart" | "stop";

/** Los botones que tienen sentido ahora. Mientras algo está en marcha, ninguno. */
function available({ state, problem, shutdown }: ServerStatus): PowerAction[] {
  if (shutdown) return [];
  if (state === "running") return ["restart", "stop"];
  if (state === "stopped" || problem === "start_failed") return ["start"];
  return problem === "stop_stuck" ? ["stop"] : [];
}

function consequence(players: number, verb: "apaga" | "reinicia") {
  if (players === 0) return `No hay nadie jugando: se ${verb} en el momento.`;
  const notice = `en el chat y a los ${SHUTDOWN_NOTICE_SECONDS} segundos se ${verb}.`;
  return players === 1 ? `Hay 1 jugador conectado. Se le avisa ${notice}` : `Hay ${players} jugadores conectados. Se les avisa ${notice}`;
}

/** Prender, apagar y reiniciar. Lo que se ve sale de lo que informa el agente, no de lo que se apretó. */
export function PowerControls({ status }: { status: ServerStatus }) {
  const { state, since, shutdown, playersOnline } = status;
  const { send, busy, error } = useAction(`${state} ${since} ${shutdown?.at}`);
  // Con `disabled` el botón perdería el foco: queda enfocable, pero no hace nada.
  const waiting = { "aria-disabled": busy, onClick: (event: { preventDefault: () => void }) => busy && event.preventDefault() };
  const buttons: Record<PowerAction, ReactElement> = {
    start: <BlockButton key="start" {...waiting} onClick={() => send("server.start", {})}>Prender</BlockButton>,
    restart: (
      <ConfirmDialog
        key="restart"
        trigger={<BlockButton variant="neutral" {...waiting}>Reiniciar</BlockButton>}
        title="¿Reiniciar el server?"
        confirmLabel="Reiniciar"
        onConfirm={() => send("server.restart", {})}
      >
        <p>{consequence(playersOnline, "reinicia")}</p>
        <p className="mt-2">Vuelve solo en alrededor de un minuto.</p>
      </ConfirmDialog>
    ),
    stop: (
      <ConfirmDialog
        key="stop"
        trigger={<BlockButton variant="destructive" {...waiting}>Apagar</BlockButton>}
        title="¿Apagar el server?"
        confirmLabel="Apagar"
        onConfirm={() => send("server.stop", {})}
      >
        <p>{consequence(playersOnline, "apaga")}</p>
        <p className="mt-2">Nadie va a poder entrar hasta que lo prendas.</p>
      </ConfirmDialog>
    ),
  };
  return (
    <div role="group" aria-label="Prender y apagar" className="flex max-w-sm flex-col gap-3 md:items-end">
      <div className="flex flex-wrap gap-2.5">{available(status).map((action) => buttons[action])}</div>
      <p role="alert" className={error ? "bg-destructive text-destructive-foreground rounded-sm px-4 py-2 font-medium" : undefined}>{error}</p>
      {/* La cuenta regresiva está a la vista; leída en voz alta, alcanza con decirlo una vez. */}
      <p role="status" className="sr-only">{shutdown && `Ya se avisó en el chat: el server se ${shutdown.restart ? "reinicia" : "apaga"} en ${SHUTDOWN_NOTICE_SECONDS} segundos.`}</p>
    </div>
  );
}
