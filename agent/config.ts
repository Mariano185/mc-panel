import { statSync } from "node:fs";

export type Config = { socketPath: string } & ({ mode: "simulated"; readOnly: boolean } | { mode: "real"; dir: string; service: string; port: number; historyPath: string });

/** Los nombres que acepta systemd, sin comodines ni nada que parezca una opción. */
const SERVICE_NAME = /^[A-Za-z0-9_][A-Za-z0-9:_.@-]*$/;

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
  if (mode !== "simulated" && mode !== "real") throw new ConfigError(['AGENT_MODE tiene que ser "simulated" o "real".']);
  // Prendida de fábrica: para poder cambiar algo hay que pedirlo.
  const readOnly = env.AGENT_READ_ONLY || "true";
  if (readOnly !== "true" && readOnly !== "false") problems.push("AGENT_READ_ONLY tiene que ser true o false.");
  const socketPath = env.AGENT_SOCKET || "data/agent.sock";

  let config: Config;
  if (mode === "simulated") config = { mode, socketPath, readOnly: readOnly === "true" };
  else {
    if (readOnly === "false") problems.push("AGENT_READ_ONLY no puede ser false: por ahora, a un server de verdad solo se lo puede mirar.");
    config = {
      mode,
      socketPath,
      dir: required("MINECRAFT_DIR", "la carpeta del server", isDirectory, "no es una carpeta que se pueda ver"),
      service: required("MINECRAFT_SERVICE", "el servicio de systemd que lo prende", (name) => SERVICE_NAME.test(name), "no es un nombre de servicio válido"),
      port: Number(required("MINECRAFT_PORT", "el puerto del juego", isPort, "tiene que ser un puerto, de 1 a 65535")),
      historyPath: env.AGENT_HISTORY || "data/history.sqlite",
    };
  }
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

const isDirectory = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isPort = (text: string) => /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65535;
