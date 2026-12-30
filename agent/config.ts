import { statSync } from "node:fs";
import { isAbsolute } from "node:path";

/** Lo que hace falta para mirar un server de verdad, lo prenda quien lo prenda. */
interface Watched {
  dir: string;
  port: number;
  historyPath: string;
}

export type Config = { socketPath: string } & (
  | { mode: "simulated"; readOnly: boolean }
  | ({ mode: "real"; service: string } & Watched)
  | ({ mode: "docker"; readOnly: boolean; container: string; dockerSocket: string; memory: string } & Watched)
);

/** Los nombres que acepta systemd, sin comodines ni nada que parezca una opción. */
const SERVICE_NAME = /^[A-Za-z0-9_][A-Za-z0-9:_.@-]*$/;

/** Los nombres que acepta Docker. */
const CONTAINER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]+$/;

/** La memoria, como la escribe Java. */
const MEMORY = /^[1-9]\d{0,5}[MG]$/;

/** Junta todo lo que falta o está mal, para no tener que arreglarlo de a uno. */
export class ConfigError extends Error {
  constructor(problems: string[]) {
    super(["El agente no puede arrancar con esta configuración:", ...problems.map((problem) => `- ${problem}`)].join("\n"));
  }
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];
  /** El valor, o "" después de anotar qué tiene de malo. */
  const required = (name: string, what: string, isValid: (value: string) => boolean, expected: string) => {
    const value = env[name] ?? "";
    if (value === "") problems.push(`Falta ${name}: ${what}.`);
    else if (!isValid(value)) problems.push(`${name} ${expected}.`);
    return value;
  };

  const mode = env.AGENT_MODE || "simulated";
  if (mode !== "simulated" && mode !== "real" && mode !== "docker") throw new ConfigError(['AGENT_MODE tiene que ser "simulated", "real" o "docker".']);
  // Prendida de fábrica: para poder cambiar algo hay que pedirlo.
  const readOnly = env.AGENT_READ_ONLY || "true";
  if (readOnly !== "true" && readOnly !== "false") problems.push("AGENT_READ_ONLY tiene que ser true o false.");
  const socketPath = env.AGENT_SOCKET || "data/agent.sock";

  let config: Config;
  if (mode === "simulated") config = { mode, socketPath, readOnly: readOnly === "true" };
  else {
    if (mode === "real" && readOnly === "false") problems.push("AGENT_READ_ONLY no puede ser false: a un server que corre con systemd solo se lo puede mirar. Para manejarlo tiene que correr en Docker.");
    const watched: Watched = {
      dir: required("MINECRAFT_DIR", "la carpeta del server", isDirectory, "no es una carpeta que se pueda ver"),
      port: Number(required("MINECRAFT_PORT", "el puerto del juego", isPort, "tiene que ser un puerto, de 1 a 65535")),
      historyPath: env.AGENT_HISTORY || "data/history.sqlite",
    };
    if (mode === "real") config = { mode, socketPath, ...watched, service: required("MINECRAFT_SERVICE", "el servicio de systemd que lo prende", (name) => SERVICE_NAME.test(name), "no es un nombre de servicio válido") };
    else {
      config = {
        mode,
        socketPath,
        readOnly: readOnly === "true",
        ...watched,
        container: required("MINECRAFT_CONTAINER", "el nombre del contenedor donde corre", (name) => CONTAINER_NAME.test(name), "no es un nombre de contenedor válido"),
        dockerSocket: required("DOCKER_SOCKET", "el socket de Docker", isAbsolute, "tiene que ser una ruta completa, como /run/user/1000/docker.sock"),
        // Es para crear el contenedor: si solo se mira, no hace falta.
        memory: readOnly === "true" ? "" : required("MINECRAFT_MEMORY", "la memoria para el server, como 4G", (memory) => MEMORY.test(memory), "tiene que ser como 4G o 4096M"),
      };
    }
  }
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

const isDirectory = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isPort = (text: string) => /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65535;
