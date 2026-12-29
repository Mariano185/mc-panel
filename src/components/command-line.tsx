import { type ClipboardEvent, type DragEvent, type KeyboardEvent, type SubmitEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { commandProblem, hasLineBreaks } from "../../agent/console-command.ts";
import type { ServerStatus } from "../../agent/minecraft-server.ts";
import { useCommandHistory } from "@/hooks/use-command-history";
import { whyNoCommands } from "@/lib/console";
import { sendAction } from "@/lib/send-action";

/** Los botones rápidos completan el campo. `say` queda con un espacio, listo para escribir el mensaje. */
const QUICK_COMMANDS = [
  { label: "list", command: "list" },
  { label: "tps", command: "tps" },
  { label: "say", command: "say " },
  { label: "time set day", command: "time set day" },
  { label: "weather clear", command: "weather clear" },
  { label: "save-all", command: "save-all" },
];

const MULTILINE_PASTE = "Lo que pegaste tiene varias líneas, y un comando va en una sola. Pegá de a uno.";

interface Props {
  /** null mientras no llega lo que informa el agente. */
  status: ServerStatus | null;
  /** Si esta cuenta también puede apagar y reiniciar. */
  managesPower: boolean;
  /** Avisa que salió un comando, para mostrar la respuesta. */
  onSent: () => void;
}

/**
 * La línea para escribirle a la consola de Minecraft. Lo escrito se manda sin confirmación: el agente revisa que sea
 * una sola línea, y `stop` y `restart` los pasa por Apagar y Reiniciar.
 */
export function CommandLine({ status, managesPower, onSent }: Props) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const history = useCommandHistory();
  const blocked = whyNoCommands(status);
  const disabled = blocked !== null;
  const inputId = useId();
  const reasonId = useId();

  // Un control deshabilitado pierde el foco y quien usa el teclado vuelve al principio de la página: lo toma el formulario.
  // Tiene que ser antes de que el navegador lo saque, que es al dibujar.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (disabled && focused !== form.current && form.current!.contains(focused)) form.current!.focus();
  }, [disabled]);

  // Un rechazo de antes ya no vale cuando el server vuelve a recibir comandos.
  useEffect(() => {
    if (!blocked) setError(null);
  }, [blocked]);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (sending || blocked) return;
    const problem = commandProblem(text);
    if (problem) return setError(problem);
    const command = text.trim();
    setSending(true);
    setError(null);
    try {
      await sendAction("console.send", { command });
      history.remember(command);
      // Si mientras tanto siguió escribiendo, no se lo borra.
      setText((current) => (current === text ? "" : current));
      onSent();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setSending(false);
    }
  };

  const browse = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const next = event.key === "ArrowUp" ? history.older(text) : event.key === "ArrowDown" ? history.newer() : null;
    if (next === null) return;
    event.preventDefault();
    setText(next);
    setError(null);
  };

  // Un campo de una línea junta las líneas de lo que se pega: "say hola" y "stop" quedarían "say holastop".
  const rejectLines = (event: ClipboardEvent | DragEvent, pasted: string) => {
    if (!hasLineBreaks(pasted)) return;
    event.preventDefault();
    setError(MULTILINE_PASTE);
  };

  const fill = (command: string) => {
    history.leave();
    input.current!.focus();
    setText(command);
    setError(null);
  };

  return (
    <form ref={form} tabIndex={-1} onSubmit={submit} aria-label="Mandar un comando" className="flex flex-col gap-2 outline-none">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <label htmlFor={inputId} className="sr-only">Comando</label>
          <input
            id={inputId}
            ref={input}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
            onKeyDown={browse}
            onPaste={(event) => rejectLines(event, event.clipboardData.getData("text"))}
            onDrop={(event) => rejectLines(event, event.dataTransfer.getData("text"))}
            disabled={disabled}
            aria-describedby={reasonId}
            aria-invalid={error !== null}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="send"
            placeholder={disabled ? "" : "Escribí un comando, por ejemplo list"}
            className="peer bg-log placeholder:text-log-faint h-11 w-full rounded-md pr-3 pl-8 font-mono disabled:opacity-60"
          />
          <span aria-hidden="true" className="text-line-command pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono peer-disabled:opacity-60">&gt;</span>
        </div>
        <button
          type="submit"
          disabled={disabled}
          aria-disabled={sending}
          className="bg-primary text-primary-foreground min-h-11 rounded-md px-5 font-semibold disabled:opacity-60 aria-disabled:opacity-60"
        >
          Mandar
        </button>
      </div>
      <p id={reasonId} className="text-muted-foreground text-sm">
        {blocked ?? `Se manda sin confirmar. ${managesPower ? "stop y restart avisan a los que juegan, igual que los botones del Inicio." : "Para stop y restart hace falta también el permiso de prender y apagar."}`}
      </p>
      <p role="alert" className={error ? "bg-destructive text-destructive-foreground rounded-sm px-4 py-2 font-medium" : undefined}>
        {error}
      </p>
      <div role="group" aria-label="Comandos comunes" className="flex flex-wrap items-center gap-1.5">
        <span aria-hidden="true" className="text-muted-foreground mr-1 text-sm">Comandos comunes:</span>
        {QUICK_COMMANDS.map(({ label, command }) => (
          <button
            key={label}
            type="button"
            disabled={disabled}
            onClick={() => fill(command)}
            className="bg-muted hover:bg-input min-h-11 rounded-md px-3 font-mono text-sm disabled:opacity-60 disabled:hover:bg-muted"
          >
            {label}
          </button>
        ))}
      </div>
    </form>
  );
}
