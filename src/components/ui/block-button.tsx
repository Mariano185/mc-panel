import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const VARIANTS = {
  primary: "bg-primary text-primary-foreground",
  neutral: "bg-paper text-paper-foreground",
  destructive: "bg-destructive text-destructive-foreground",
};

/** El botón con aspecto de bloque: tiene un canto abajo y se hunde al apretarlo. */
export function BlockButton({ variant = "primary", className, ...props }: ComponentProps<"button"> & { variant?: keyof typeof VARIANTS }) {
  return (
    <button
      className={cn(
        "min-h-13 rounded-sm px-6 pb-1 font-bold shadow-[inset_0_-5px_0_rgb(0_0_0/0.24)]",
        "transition-transform duration-75 hover:brightness-110 active:translate-y-[3px] motion-reduce:transition-none",
        "aria-disabled:cursor-default aria-disabled:opacity-60 aria-disabled:hover:brightness-100 aria-disabled:active:translate-y-0",
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}
