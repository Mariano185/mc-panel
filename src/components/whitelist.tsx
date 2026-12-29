import { type SubmitEvent, useId, useRef, useState } from "react";
import type { Player, ServerStatus, Whitelist } from "../../agent/minecraft-server.ts";
import { PLAYER_NAME_MAX_LENGTH, sameName } from "../../agent/params.ts";
import { useAction } from "@/hooks/use-action";
import { useHydrated } from "@/hooks/use-hydrated";
import { useKeptFocus } from "@/hooks/use-kept-focus";
import {
  addProblem, enableSummary, lastNameWarning, outsiders, outsidersWarning, removeConsequence, whyNoWhitelistChanges,
} from "@/lib/whitelist";
import { BlockButton } from "./ui/block-button";
import { ConfirmDialog, openerProps } from "./ui/confirm-dialog";
import { WalkerFace } from "./walker-drawing";

interface Props {
  whitelist: Whitelist;
  players: Player[];
  status: ServerStatus;
  /** Si esta cuenta la puede cambiar. */
  manages: boolean;
}

/**
 * Si está prendida, quiénes figuran y cómo cambiarla. Es opcional: el panel nunca la prende solo ni la recomienda.
 * Prenderla y sacar a alguien preguntan antes; agregar y apagarla, no. Sin permiso, o en solo lectura, se ve pero no se cambia.
 * Lo que se ve sale de lo que informa el agente, no de lo que se apretó.
 */
export function WhitelistSection({ whitelist: { enabled, names }, players, status, manages }: Props) {
  const heading = useId();
  const moment = `${status.state} ${enabled} ${names.join(" ")}`;
  const { send, busy, error } = useAction(moment);
  const group = useKeptFocus<HTMLElement>(moment);
  const blocked = whyNoWhitelistChanges(status);
  // La página llega armada desde el panel: hasta que React se engancha, un clic o una tecla no harían nada.
  const hydrated = useHydrated();
  const disabled = !hydrated || busy || blocked !== null;
  const opener = openerProps(disabled);
  const known = (name: string) => players.find((player) => sameName(player.name, name));
  const lastName = lastNameWarning({ enabled, names });
  // Prendida, los que juegan sin figurar se quedan hasta que salen. Apagada, la confirmación avisa lo mismo antes de prenderla.
  const outside = outsiders(players, names);
  return (
    <section {...group} aria-labelledby={heading} className="flex flex-col gap-3 border-t pt-6 outline-none">
      <h2 id={heading} className="text-2xl font-bold">Lista blanca</h2>
      <p>{enabled ? "Prendida: solo pueden entrar los que figuran en ella." : "Apagada: puede entrar cualquiera que no esté baneado."}</p>
      {enabled && outside.length > 0 && <p className="bg-muted rounded-md px-3 py-2">{outsidersWarning(outside)}</p>}
      {manages && (
        <div className="flex flex-wrap items-center gap-2.5">
          {enabled ? (
            <BlockButton variant="neutral" aria-disabled={disabled} onClick={() => !disabled && send("whitelist.disable", {})}>
              Apagar la lista blanca
            </BlockButton>
          ) : (
            <ConfirmDialog
              trigger={<BlockButton variant="neutral" {...opener}>Prender la lista blanca</BlockButton>}
              title="¿Prender la lista blanca?"
              confirmLabel="Prender"
              // Vacía, el agente la prende solo si el aviso estuvo a la vista al confirmar.
              onConfirm={() => void send("whitelist.enable", { confirmed: names.length === 0 })}
            >
              <p className={names.length === 0 ? "font-semibold" : undefined}>{enableSummary(names)}</p>
              {outside.length > 0 && <p className="mt-2">{outsidersWarning(outside)}</p>}
            </ConfirmDialog>
          )}
        </div>
      )}
      {names.length === 0 ? (
        enabled ? <p className="font-semibold">La lista está vacía: no puede entrar nadie.</p> : <p className="text-muted-foreground">Todavía no hay nadie en la lista.</p>
      ) : (
        <ul aria-label="Nombres en la lista blanca" className="flex flex-col">
          {names.map((name) => (
            <li key={name} className="flex min-h-11 items-center gap-3 border-b py-1">
              <WalkerFace name={name} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
              {manages && (
                <ConfirmDialog
                  trigger={
                    <button
                      type="button"
                      {...opener}
                      aria-label={`Sacar a ${name} de la lista blanca`}
                      className="text-link-light ml-auto min-h-11 rounded-md px-3 font-semibold hover:underline aria-disabled:cursor-default aria-disabled:opacity-60 aria-disabled:hover:no-underline"
                    >
                      Sacar
                    </button>
                  }
                  title={`¿Sacar a ${name} de la lista blanca?`}
                  confirmLabel="Sacar"
                  onConfirm={() => void send("whitelist.remove", { name })}
                >
                  <p>{removeConsequence({ enabled, player: known(name) })}</p>
                  {lastName && <p className="mt-2 font-semibold">{lastName}</p>}
                </ConfirmDialog>
              )}
            </li>
          ))}
        </ul>
      )}
      {manages && <AddForm names={names} disabled={disabled} hydrated={hydrated} onAdd={(name) => send("whitelist.add", { name })} />}
      {manages && blocked && <p className="text-muted-foreground">{blocked}</p>}
      {manages && <p role="alert" className={error ? "bg-destructive text-destructive-foreground rounded-sm px-4 py-2 font-medium" : undefined}>{error}</p>}
    </section>
  );
}

interface AddFormProps {
  names: string[];
  disabled: boolean;
  hydrated: boolean;
  /** true si el agente lo agregó. */
  onAdd: (name: string) => Promise<boolean>;
}

/** Agrega sin preguntar. Lo escrito se revisa antes de mandarlo: si no sirve, lo dice mientras se escribe. */
function AddForm({ names, disabled, hydrated, onAdd }: AddFormProps) {
  const [text, setText] = useState("");
  // "Escribí un nombre" se dice solo si se intentó agregar con el campo vacío.
  const [tried, setTried] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const hint = useId();
  const problem = text.trim() === "" && !tried ? null : addProblem(text, names);
  const add = async (event: SubmitEvent) => {
    event.preventDefault();
    if (disabled) return;
    const name = text.trim();
    if (addProblem(name, names)) {
      setTried(true);
      return input.current?.focus();
    }
    // Se vacía enseguida: si no, cuando llega la lista nueva, por un instante diría que ya está.
    setText("");
    if (!(await onAdd(name))) setText((current) => current || name);
  };
  return (
    <form onSubmit={add} noValidate className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold">Agregar un nombre</label>
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          id={id}
          ref={input}
          value={text}
          disabled={!hydrated}
          onChange={(event) => {
            setText(event.target.value);
            setTried(false);
          }}
          aria-describedby={hint}
          aria-invalid={problem !== null}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="done"
          className="bg-card border-input aria-invalid:border-destructive h-11 w-full rounded-md border px-3 sm:w-60"
        />
        <BlockButton type="submit" aria-disabled={disabled}>Agregar</BlockButton>
      </div>
      <p
        id={hint}
        className={problem ? "bg-destructive text-destructive-foreground self-start rounded-sm px-3 py-1 text-sm font-semibold" : "text-muted-foreground text-sm"}
      >
        {problem ?? `Aunque todavía no haya jugado. Letras sin tilde, números y _, hasta ${PLAYER_NAME_MAX_LENGTH}.`}
      </p>
    </form>
  );
}
