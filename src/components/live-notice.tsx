import { useLive } from "@/hooks/use-live";

const PROBLEMS = {
  agent_down: "El agente no responde. Fijate que esté corriendo. Mientras tanto, lo que ves puede estar viejo.",
  panel_down: "Se cortó la conexión con el panel. Reintentando…",
};

/** Los avisos que van arriba de todas las pantallas: el modo demo y los cortes. */
export function LiveNotice({ initiallySimulated }: { initiallySimulated: boolean }) {
  const { connection, snapshot } = useLive();
  const problem = connection === "agent_down" || connection === "panel_down" ? PROBLEMS[connection] : null;
  return (
    <>
      {(snapshot?.status.simulated ?? initiallySimulated) && (
        <p className="bg-muted px-4 py-2 text-sm md:px-8">Modo demo: los datos son inventados.</p>
      )}
      <div role="status" className="sticky top-0 z-10">
        {problem && <p className="bg-destructive text-destructive-foreground px-4 py-3 font-semibold md:px-8">{problem}</p>}
      </div>
    </>
  );
}
