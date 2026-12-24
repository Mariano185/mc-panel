import { useId, useRef, useState } from "react";
import { REASON_MAX_LENGTH, reasonProblem } from "../../agent/console-command.ts";
import type { Player, ServerStatus, Whitelist } from "../../agent/minecraft-server.ts";
import { useAction } from "@/hooks/use-action";
import { useHydrated } from "@/hooks/use-hydrated";
import { useKeptFocus } from "@/hooks/use-kept-focus";
import { whyNoPlayerActions } from "@/lib/players";
import { mayReturn } from "@/lib/whitelist";
import { BlockButton } from "./ui/block-button";
import { ConfirmDialog, openerProps } from "./ui/confirm-dialog";

/**
 * Echar, banear y sacar el ban. Echar y banear preguntan antes, porque molestan a alguien; sacar el ban, no.
 * Lo que se ve sale de lo que informa el agente, no de lo que se apretó.
 */
export function PlayerActions({ player, status, whitelist }: { player: Player; status: ServerStatus; whitelist: Whitelist | null }) {
  const { name, ipBan } = player;
  const moment = `${name} ${player.status} ${player.since} ${ipBan} ${status.state}`;
  const { send, busy, error } = useAction(moment);
  const group = useKeptFocus<HTMLDivElement>(moment);
  const blocked = whyNoPlayerActions(status);
  // La página llega armada desde el panel: hasta que React se engancha, un clic no haría nada.
  const hydrated = useHydrated();
  const disabled = !hydrated || busy || blocked !== null;
  const opener = openerProps(disabled);
  // Un ban de su IP que no es suyo no se libera desde acá.
  const banned = player.status === "banned" || ipBan === "own";
  return (
    <div {...group} role="group" aria-label="Echar o banear" className="flex flex-col gap-3 outline-none">
      <div className="flex flex-wrap items-center gap-2.5">
        {player.status === "online" && (
          <KickButton
            name={name}
            mayReturn={mayReturn(whitelist, name)}
            opener={opener}
            onKick={(reason) => send("players.kick", { name, reason })}
          />
        )}
        {!banned && (
          <BanButton player={player} opener={opener} onBan={(reason, withIp) => send("players.ban", { name, reason, withIp })} />
        )}
        {banned && (
          <BlockButton aria-disabled={disabled} onClick={() => !disabled && send("players.unban", { name })}>Sacar el ban</BlockButton>
        )}
        {banned && ipBan && (
          <p className="text-muted-foreground text-sm">{ipBan === "own" ? "También libera su IP." : "Su IP queda baneada por otro ban."}</p>
        )}
      </div>
      {blocked && <p className="text-muted-foreground">{blocked}</p>}
      <p role="alert" className={error ? "bg-destructive text-destructive-foreground rounded-sm px-4 py-2 font-medium" : undefined}>{error}</p>
    </div>
  );
}

type Opener = ReturnType<typeof openerProps>;

/** `mayReturn`: si después puede volver a entrar. Con la lista blanca prendida, si no figura, no puede. */
function KickButton({ name, mayReturn, opener, onKick }: { name: string; mayReturn: boolean; opener: Opener; onKick: (reason: string) => void }) {
  const reason = useReason();
  return (
    <ConfirmDialog
      trigger={<BlockButton variant="neutral" {...opener}>Echar</BlockButton>}
      title={`¿Echar a ${name}?`}
      confirmLabel="Echar"
      onOpen={reason.clear}
      onConfirm={() => reason.check() && void onKick(reason.text)}
      fields={<ReasonField {...reason} hint="Lo ve en su pantalla al salir." />}
    >
      <p>{mayReturn ? "Sale del server, pero puede volver a entrar cuando quiera." : "Sale del server y no va a poder volver a entrar: no está en la lista blanca."}</p>
    </ConfirmDialog>
  );
}

function BanButton({ player, opener, onBan }: { player: Player; opener: Opener; onBan: (reason: string, withIp: boolean) => void }) {
  const reason = useReason();
  // Viene marcada: así el ban es más difícil de esquivar.
  const [withIp, setWithIp] = useState(true);
  const ipHint = useId();
  // Sin su IP, o si ya está baneada por otro ban, se banea solo el nombre.
  const canBanIp = player.ipKnown && player.ipBan === null;
  const nameOnly = !player.ipKnown ? "No se conoce su IP" : "Su IP ya está baneada por otro ban";
  return (
    <ConfirmDialog
      trigger={<BlockButton variant="destructive" {...opener}>Banear</BlockButton>}
      title={`¿Banear a ${player.name}?`}
      confirmLabel="Banear"
      onOpen={() => {
        reason.clear();
        setWithIp(true);
      }}
      onConfirm={() => reason.check() && void onBan(reason.text, withIp && canBanIp)}
      fields={
        <>
          <ReasonField {...reason} hint="Lo ve cuando intenta entrar." />
          {canBanIp ? (
            <label className="mt-4 flex items-start gap-3">
              <input
                type="checkbox"
                checked={withIp}
                onChange={(event) => setWithIp(event.target.checked)}
                aria-describedby={ipHint}
                className="accent-destructive mt-0.5 size-5 shrink-0"
              />
              <span>
                <span className="font-semibold">Banear también la IP</span>
                <span id={ipHint} className="text-paper-muted block text-sm">
                  Así cuesta más volver con otro nombre. El motivo del ban de la IP lleva su nombre, y lo puede ver.
                </span>
              </span>
            </label>
          ) : (
            <p className="mt-4">{nameOnly}: se banea solo el nombre.</p>
          )}
        </>
      }
    >
      <p>
        {player.status === "online"
          ? "Sale del server y no puede volver a entrar hasta que le saques el ban."
          : "No puede volver a entrar hasta que le saques el ban."}
      </p>
    </ConfirmDialog>
  );
}

/** El motivo que se escribe en un diálogo: si no sirve, lo dice mientras se escribe, y no deja confirmar. */
function useReason() {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const problem = reasonProblem(text);
  return {
    text,
    problem,
    input,
    change: setText,
    clear: () => setText(""),
    /** true si se puede mandar. Si no, deja el foco en el campo, que dice por qué. */
    check: () => {
      if (problem) input.current?.focus();
      return problem === null;
    },
  };
}

function ReasonField({ text, problem, input, change, hint }: ReturnType<typeof useReason> & { hint: string }) {
  const id = useId();
  const hintId = useId();
  return (
    <div className="mt-4 flex flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold">
        Motivo <span className="text-paper-muted font-normal">(opcional)</span>
      </label>
      <input
        id={id}
        ref={input}
        value={text}
        onChange={(event) => change(event.target.value)}
        aria-describedby={hintId}
        aria-invalid={problem !== null}
        autoComplete="off"
        enterKeyHint="done"
        className="border-paper-border h-11 rounded-md border-2 bg-white px-3 aria-invalid:border-destructive"
      />
      <p id={hintId} className={problem ? "text-destructive text-sm font-semibold" : "text-paper-muted text-sm"}>
        {problem ?? `${hint} Hasta ${REASON_MAX_LENGTH} caracteres.`}
      </p>
    </div>
  );
}
