import type { Cheat } from "../../agent/minecraft-server.ts";
import { useLive } from "@/hooks/use-live";
import { CHEAT_LOG } from "@/lib/cheats";
import { type InitialLog, LogScreen } from "./log-screen";

/** Todas las trampas, desde la primera. */
export function CheatLog({ initial, search }: { initial: InitialLog<Cheat>; search: string }) {
  const { snapshot } = useLive();
  return (
    <LogScreen
      log={CHEAT_LOG}
      title="Historial de tramposos"
      titleColor="text-cheat"
      intro="Quién se puso en creativo y por cuánto tiempo. Lo ven todos los que entran al server, no se borra y nadie queda afuera."
      status={snapshot?.status ?? initial.status}
      recent={snapshot?.cheats}
      initial={initial}
      search={search}
    />
  );
}
