import type { ActivityItem } from "../../agent/minecraft-server.ts";
import { useLive } from "@/hooks/use-live";
import { ACTIVITY_LOG, ACTIVITY_LOG_WITH_COMMANDS } from "@/lib/activity";
import { type InitialLog, LogScreen } from "./log-screen";

/** Lo que va pasando en el server. `commands` es si esta cuenta ve también los comandos. */
export function ActivityLog({ initial, search, commands }: { initial: InitialLog<ActivityItem>; search: string; commands: boolean }) {
  const { snapshot } = useLive();
  return (
    <LogScreen
      log={commands ? ACTIVITY_LOG_WITH_COMMANDS : ACTIVITY_LOG}
      title="Bitácora"
      intro={<>Lo que va pasando en el server: quién entra, quién sale, cuándo se prende, se apaga o se cae, y qué hizo cada uno desde el panel. Las trampas van aparte, en el <a href="tramposos" className="text-link-light font-semibold hover:underline">historial de tramposos</a>.</>}
      status={snapshot?.status ?? initial.status}
      recent={snapshot?.activity}
      initial={initial}
      search={search}
    />
  );
}
