import { useEffect, useState } from "react";
import type { ServerState as State, ServerStatus } from "../../agent/minecraft-server.ts";

const TITLES: Record<State, string> = {
  running: "Prendido",
  stopped: "Apagado",
  starting: "Prendiendo…",
  stopping: "Guardando el mundo…",
};

export function ServerState({ initial }: { initial: ServerStatus | null }) {
  const [status, setStatus] = useState(initial);

  useEffect(() => {
    const timer = setInterval(async () => {
      const response = await fetch("/api/status").catch(() => null);
      if (response?.status === 401) return location.assign("/login");
      setStatus(response?.ok ? await response.json() : null);
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  if (!status) return <p className="p-4 md:p-8">El agente no responde. Fijate que esté corriendo.</p>;
  return (
    <>
      {status.simulated && <p className="bg-muted px-4 py-2 text-sm md:px-8">Modo demo: los datos son inventados.</p>}
      <div className="p-4 md:p-8">
        <h1 className="font-display text-5xl font-semibold">{TITLES[status.state]}</h1>
        <p className="text-muted-foreground mt-2">
          {status.playersOnline} de {status.maxPlayers} jugadores, {status.version}
        </p>
      </div>
    </>
  );
}
