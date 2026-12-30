import type { Cheat } from "../../agent/minecraft-server.ts";
import { useLive } from "@/hooks/use-live";
import { CHEAT_LOG } from "@/lib/cheats";
import { type InitialLog, LogScreen } from "./log-screen";
import { PluginNotice } from "./plugin-notice";

/** Todas las trampas, desde la primera. */
export function CheatLog({ initial, search }: { initial: InitialLog<Cheat>; search: string }) {
  const { snapshot } = useLive();
  const status = snapshot?.status ?? initial.status;
  return (
    <LogScreen
      log={CHEAT_LOG}
      title="Historial de tramposos"
      titleColor="text-cheat"
      intro="Quién se puso en creativo o espectador, qué sacó y qué construyó ahí, quién recibió o perdió op, y quién usó comandos para dar cosas o volar, también desde el panel. Lo ven todos los que tienen acceso al server, no se borra y nadie queda exceptuado."
      notice={status && <PluginNotice plugin={status.plugin} />}
      status={status}
      recent={snapshot?.cheats}
      initial={initial}
      search={search}
    />
  );
}
