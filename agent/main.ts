import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { startAgent } from "./agent.ts";
import { SimulatedServer } from "./simulated-server.ts";

const mode = process.env.AGENT_MODE ?? "simulated";
const socketPath = process.env.AGENT_SOCKET ?? "data/agent.sock";

if (mode !== "simulated") {
  console.error(`AGENT_MODE=${mode} no existe todavía: por ahora el agente solo tiene el modo "simulated".`);
  process.exit(1);
}

await mkdir(dirname(socketPath), { recursive: true });
const server = new SimulatedServer({ seed: Date.now() });
const agent = await startAgent({ server, socketPath });
const clock = setInterval(() => server.tick(), 1000);
console.log(`Agente simulado escuchando en ${socketPath}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(clock);
    await agent.close();
  });
}
