import { mkdir } from "node:fs/promises";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { startAgent } from "./agent.ts";
import { CheatFiles } from "./cheat-files.ts";
import { type Config, readConfig } from "./config.ts";
import { askGame } from "./game-status.ts";
import { History, WITHOUT_HISTORY } from "./history.ts";
import { LogFile } from "./log-file.ts";
import type { AnyServer } from "./minecraft-server.ts";
import { PlayerFiles } from "./player-files.ts";
import { RealServer } from "./real-server.ts";
import { readRconSettings } from "./server-properties.ts";
import { SimulatedServer } from "./simulated-server.ts";
import { showService } from "./systemd.ts";
import { readUsage } from "./usage.ts";

const LOOK_EVERY_MS = 2000;
const READ_LOG_EVERY_MS = 250;
const READ_CHEATS_EVERY_MS = 1000;
/** El TPS se pregunta por RCON, y cada consulta deja líneas en el registro: alcanza con una por minuto. */
const MEASURE_TPS_EVERY_MS = 60_000;
/** Donde el sistema muestra los grupos de control (cgroup v2), con lo que gasta cada servicio. */
const CGROUPS = "/sys/fs/cgroup";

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

async function watch({ dir, service, port, historyPath }: Extract<Config, { mode: "real" }>): Promise<Followed> {
  const log = join(dir, "logs", "latest.log");
  const history = await openHistory(historyPath);
  const server = new RealServer({
    history,
    warn: console.error,
    showService: () => showService(service),
    askGame: () => askGame(port),
    log: new LogFile(log),
    playerFiles: new PlayerFiles(dir, { warn: console.error }),
    cheatFiles: new CheatFiles(join(dir, "plugins", "McPanel"), { warn: console.error }),
    rconSettings: () => readRconSettings(dir),
    usage: (controlGroup) => readUsage(join(CGROUPS, controlGroup)),
    cpus: cpus().length,
  });
  await server.look().catch((error: Error) => {
    throw new Error(`No se puede mirar el servicio ${service}. ${error.message}`);
  });
  // Al arrancar se lee el registro entero, para tener las últimas líneas y saber quién está conectado.
  const cannotRead = `No se puede leer el registro ${log}.`;
  await server.readLog().catch((error: Error) => console.error(`${cannotRead} ${error.message}`));
  const cannotReadPlayers = "No se pueden leer los archivos de los jugadores.";
  await server.readPlayers().catch((error: Error) => console.error(`${cannotReadPlayers} ${error.message}`));
  const cannotReadCheats = "No se puede leer o guardar lo que anota el plugin.";
  await server.readCheats().catch((error: Error) => console.error(`${cannotReadCheats} ${error.message}`));
  // El primer TPS se pide enseguida, sin esperarlo: si RCON no contesta, el resto arranca igual.
  const cannotMeasure = "No se puede medir el TPS.";
  void server.measureTps().catch((error: Error) => console.error(`${cannotMeasure} ${error.message}`));
  const stops = [
    repeat(LOOK_EVERY_MS, () => server.look(), `No se puede mirar el servicio ${service}.`),
    repeat(LOOK_EVERY_MS, () => server.measureUsage(), `No se puede leer lo que gasta el servicio ${service}.`),
    // El registro se lee mucho más seguido, para que el chat llegue enseguida.
    repeat(READ_LOG_EVERY_MS, () => server.readLog(), cannotRead),
    // Casi siempre alcanza con ver que ningún archivo cambió.
    repeat(LOOK_EVERY_MS, () => server.readPlayers(), cannotReadPlayers),
    repeat(READ_CHEATS_EVERY_MS, () => server.readCheats(), cannotReadCheats),
    repeat(MEASURE_TPS_EVERY_MS, () => server.measureTps(), cannotMeasure),
  ];
  return {
    server,
    stop: () => {
      stops.forEach((stop) => stop());
      server.close();
      history?.close();
    },
  };
}

/** Sin la base el agente anda igual: solo se pierde lo de antes de arrancar. */
async function openHistory(path: string): Promise<History | null> {
  try {
    await mkdir(dirname(path), { recursive: true });
    return History.open(path);
  } catch (error) {
    console.error(`${(error as Error).message}. ${WITHOUT_HISTORY}`);
    return null;
  }
}

/** Repite una tarea, esperando a que termine la anterior. Si falla, lo dice una sola vez hasta que vuelva a andar. */
function repeat(ms: number, task: () => Promise<void>, problem: string): () => void {
  let timer: NodeJS.Timeout;
  let failing = false;
  const again = () => {
    timer = setTimeout(async () => {
      try {
        await task();
        failing = false;
      } catch (error) {
        if (!failing) console.error(`${problem} ${(error as Error).message}`);
        failing = true;
      }
      again();
    }, ms);
  };
  again();
  return () => clearTimeout(timer);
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
