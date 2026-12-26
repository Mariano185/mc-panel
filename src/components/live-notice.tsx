import type { ServerStatus } from "../../agent/minecraft-server.ts";
import { useLive } from "@/hooks/use-live";

const OUTAGES = {
  agent_down: "El agente no responde. Fijate que esté corriendo. Mientras tanto, lo que ves puede estar viejo.",
  panel_down: "Se cortó la conexión con el panel. Reintentando…",
  too_many_tabs: "Tenés el panel abierto en demasiadas pestañas. Cerrá alguna para que esta se actualice.",
};

type Mode = Pick<ServerStatus, "simulated" | "readOnly">;

/** Los avisos que van arriba de todas las pantallas: cómo está trabajando el agente y los cortes. */
export function LiveNotice({ initialMode }: { initialMode: Mode | null }) {
  const { connection, snapshot } = useLive();
  const outage = connection in OUTAGES ? OUTAGES[connection as keyof typeof OUTAGES] : null;
  const mode = snapshot?.status ?? initialMode;
  return (
    <>
      {(mode?.simulated || mode?.readOnly) && (
        <div className="bg-muted px-4 py-2 text-sm md:px-8">
          {mode.simulated && <p>Modo demo: los datos son inventados.</p>}
          {mode.readOnly && <p>Solo lectura: desde acá podés mirar el server, pero no cambiar nada.</p>}
        </div>
      )}
      <div role="status" className="sticky top-0 z-10">
        {outage && <p className="bg-destructive text-destructive-foreground px-4 py-3 font-semibold md:px-8">{outage}</p>}
      </div>
    </>
  );
}
