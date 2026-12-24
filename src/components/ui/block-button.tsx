import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** El botón con aspecto de bloque: tiene un canto abajo y se hunde al apretarlo. */
export function BlockButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      className={cn(
        "bg-primary text-primary-foreground min-h-13 rounded-sm px-6 pb-1 font-bold shadow-[inset_0_-5px_0_rgb(0_0_0/0.24)]",
        "transition-transform duration-75 hover:brightness-110 active:translate-y-[3px] motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}
