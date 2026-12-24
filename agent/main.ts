import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { startAgent } from "./agent.ts";
import { type Config, readConfig } from "./config.ts";
import { askGame } from "./game-status.ts";
import type { AnyServer } from "./minecraft-server.ts";
import { RealServer } from "./real-server.ts";
import { SimulatedServer } from "./simulated-server.ts";
import { showService } from "./systemd.ts";

const LOOK_EVERY_MS = 2000;

/** Un server en marcha, y cómo dejar de seguirlo. */
interface Followed {
  server: AnyServer;
  stop: () => void;
}

function simulate(readOnly: boolean): Followed {
  const server = new SimulatedServer({ seed: Date.now(), readOnly });
  // setInterval se atrasa de a poco: se recupera, para que la hora del server no se separe de la de verdad.
  let simulatedUntil = Date.now();
  const clock = setInterval(() => {
    for (; simulatedUntil + 1000 <= Date.now(); simulatedUntil += 1000) server.tick();
  }, 250);
  return { server, stop: () => clearInterval(clock) };
}

async function watch({ service, port }: Extract<Config, { mode: "real" }>): Promise<Followed> {
  const server = new RealServer({ showService: () => showService(service), askGame: () => askGame(port) });
  await server.look().catch((error: Error) => {
    throw new Error(`No se puede mirar el servicio ${service}. ${error.message}`);
  });
  let timer: NodeJS.Timeout;
  let failing = false;
  // Cada mirada espera a que termine la anterior.
  const lookAgain = () => {
    timer = setTimeout(async () => {
      try {
        await server.look();
        failing = false;
      } catch (error) {
        if (!failing) console.error(`No se puede mirar el servicio ${service}. ${(error as Error).message}`);
        failing = true;
      }
      lookAgain();
    }, LOOK_EVERY_MS);
  };
  lookAgain();
  return { server, stop: () => clearTimeout(timer) };
}

async function main() {
  const config = readConfig(process.env);
  const { server, stop } = config.mode === "real" ? await watch(config) : simulate(config.readOnly);
  await mkdir(dirname(config.socketPath), { recursive: true });
  const agent = await startAgent({ server, socketPath: config.socketPath });
  console.log(`Agente ${config.mode === "real" ? "" : "simulado "}escuchando en ${config.socketPath}${server.readOnly ? ", en solo lectura" : ""}`);

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, async () => {
      stop();
      await agent.close();
      // Si justo estaba mirando el server, no hace falta esperar a que termine.
      process.exit();
    });
  }
}

try {
  await main();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
