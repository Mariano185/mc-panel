import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { type ReactElement, type ReactNode, type SubmitEvent, useState } from "react";
import { BlockButton } from "./block-button";

interface ConfirmDialogProps {
  /** El botón que lo abre. Al cerrarlo, el foco vuelve ahí. */
  trigger: ReactElement;
  title: string;
  /** Qué va a pasar. Puede cambiar mientras está abierto. */
  children: ReactNode;
  /** Lo que se completa antes de confirmar, como un motivo. Va aparte de lo que se describe, y Enter confirma. */
  fields?: ReactNode;
  confirmLabel: string;
  /** Si devuelve false queda abierto: por ejemplo, si lo que se completó no sirve. */
  onConfirm: () => boolean | void;
  /** Avisa cada vez que se abre, para empezar de cero lo que se completa. */
  onOpen?: () => void;
}

/**
 * Lo que lleva el botón que abre una confirmación, para cuando no se puede usar. Con `disabled` perdería el foco:
 * queda enfocable, pero no abre nada.
 */
export const openerProps = (unavailable: boolean) => ({
  "aria-disabled": unavailable,
  onClick: (event: { preventDefault: () => void }) => unavailable && event.preventDefault(),
});

/** Pregunta antes de hacer algo que molesta a alguien. */
export function ConfirmDialog({ trigger, title, children, fields, confirmLabel, onConfirm, onOpen }: ConfirmDialogProps) {
  const [open, setOpen] = useState(false);
  const change = (next: boolean) => {
    if (next) onOpen?.();
    setOpen(next);
  };
  const confirm = (event: SubmitEvent) => {
    event.preventDefault();
    if (onConfirm() !== false) setOpen(false);
  };
  return (
    <AlertDialog.Root open={open} onOpenChange={change}>
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        {/* Un `div` y no `AlertDialog.Overlay`, que frena la página de atrás con un estilo en línea. Acá lo hace global.css. */}
        <div className="fixed inset-0 z-20 grid place-items-center overflow-y-auto bg-black/70 p-4">
          <AlertDialog.Content className="bg-paper text-paper-foreground w-full max-w-md rounded-lg p-7">
            <AlertDialog.Title className="text-xl font-bold [overflow-wrap:anywhere]">{title}</AlertDialog.Title>
            <form onSubmit={confirm}>
              <AlertDialog.Description asChild>
                <div aria-live="polite" className="mt-3">{children}</div>
              </AlertDialog.Description>
              {fields}
              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <AlertDialog.Cancel className="border-paper-border min-h-13 rounded-sm border px-6 font-semibold">Cancelar</AlertDialog.Cancel>
                <BlockButton type="submit" variant="destructive">{confirmLabel}</BlockButton>
              </div>
            </form>
          </AlertDialog.Content>
        </div>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
