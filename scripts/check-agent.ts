// Le pide algo al agente y termina bien si contesta. Lo usa "mc-panel" para saber si quedó andando.
import { askAgent } from "../src/lib/agent.ts";

try {
  await askAgent("server.status", {});
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
