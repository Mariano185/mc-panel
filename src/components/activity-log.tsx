import type { ActivityItem } from "../../agent/minecraft-server.ts";
import { useLive } from "@/hooks/use-live";
import { ACTIVITY_LOG } from "@/lib/activity";
import { type InitialLog, LogScreen } from "./log-screen";

/** Lo que va pasando en el server. */
export function ActivityLog({ initial, search }: { initial: InitialLog<ActivityItem>; search: string }) {
  const { snapshot } = useLive();
  return (
    <LogScreen
      log={ACTIVITY_LOG}
      title="Bitácora"
      intro={<>Lo que va pasando en el server: quién entra, quién sale y cuándo se prende, se apaga o se cae. Las trampas van aparte, en el <a href="tramposos" className="text-link-light font-semibold hover:underline">historial de tramposos</a>.</>}
      status={snapshot?.status ?? initial.status}
      recent={snapshot?.activity}
      initial={initial}
      search={search}
    />
  );
}
