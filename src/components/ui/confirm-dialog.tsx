import * as AlertDialog from "@radix-ui/react-alert-dialog";
import type { ReactElement, ReactNode } from "react";
import { BlockButton } from "./block-button";

interface ConfirmDialogProps {
  /** El botón que lo abre. Al cerrarlo, el foco vuelve ahí. */
  trigger: ReactElement;
  title: string;
  /** Qué va a pasar. Puede cambiar mientras está abierto. */
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
}

/** Pregunta antes de hacer algo que molesta a alguien. */
export function ConfirmDialog({ trigger, title, children, confirmLabel, onConfirm }: ConfirmDialogProps) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-20 grid place-items-center overflow-y-auto bg-black/70 p-4">
          <AlertDialog.Content className="bg-paper text-paper-foreground w-full max-w-md rounded-lg p-7">
            <AlertDialog.Title className="text-xl font-bold">{title}</AlertDialog.Title>
            <AlertDialog.Description asChild>
              <div aria-live="polite" className="mt-3">{children}</div>
            </AlertDialog.Description>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <AlertDialog.Cancel className="border-paper-border min-h-13 rounded-sm border px-6 font-semibold">Cancelar</AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <BlockButton variant="destructive" onClick={onConfirm}>{confirmLabel}</BlockButton>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Overlay>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
