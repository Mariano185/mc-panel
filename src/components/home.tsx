import type { ServerStatus } from "../../agent/minecraft-server.ts";
import { useLive } from "@/hooks/use-live";
import { Landscape } from "./landscape";
import { ServerState } from "./server-state";

export function Home({ initial }: { initial: ServerStatus | null }) {
  const status = useLive().snapshot?.status ?? initial;
  if (!status) return null;
  return (
    <section aria-label="Estado del server">
      <Landscape state={status.state} className="h-[29rem] lg:h-96">
        <header className="relative w-fit max-w-full p-4 md:p-8">
          <ServerState status={status} />
        </header>
      </Landscape>
    </section>
  );
}
