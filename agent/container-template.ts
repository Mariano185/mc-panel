import { resolve } from "node:path";

/**
 * La imagen oficial de Java, con la versión fija. La de Ubuntu y no la de Alpine: algunos plugins traen programas
 * que en Alpine no andan.
 */
export const JAVA_IMAGE = "eclipse-temurin:25-jre-noble@sha256:e1f573688f5faf6da5726c0edc3a52bfd8b160f512532ba3aa5a37a79d5c9ffb";

/** Lo que espera Docker a que guarde el mundo cuando se apaga la máquina. */
export const SAVE_LIMIT_SECONDS = 600;

/** Lo que cambia de un server a otro. Sale de la configuración de la instalación y de la carpeta del server, nunca del navegador. */
export interface ContainerOptions {
  dir: string;
  /** El puerto del juego, el mismo adentro y afuera. */
  port: number;
  /** El de RCON, o null si está apagado. */
  rconPort: number | null;
  /** La memoria para Java, como la escribe Java: "4G". */
  memory: string;
}

/** El contenedor de un server, como lo pide Docker. Todo lo demás es siempre igual. */
export function containerTemplate({ dir, port, rconPort, memory }: ContainerOptions) {
  const ports: Record<string, { HostIp?: string; HostPort: string }[]> = { [`${port}/tcp`]: [{ HostPort: String(port) }] };
  // RCON va sin cifrar y con una clave que da todos los permisos: queda para esta máquina.
  if (rconPort !== null) ports[`${rconPort}/tcp`] = [{ HostIp: "127.0.0.1", HostPort: String(rconPort) }];
  return {
    Image: JAVA_IMAGE,
    Entrypoint: ["java"],
    Cmd: [`-Xmx${memory}`, "-jar", "paper.jar", "--nogui"],
    WorkingDir: "/server",
    // El registro no dice la zona horaria: si no es la del agente, las horas salen corridas.
    Env: [`TZ=${Intl.DateTimeFormat().resolvedOptions().timeZone}`],
    // En un Docker sin root, el "root" de adentro es el usuario de Docker, que es el dueño de la carpeta.
    User: "0:0",
    // Para poder escribirle en la consola. La entrada sigue abierta aunque se corte el que escribe: así, reiniciar el agente no la deja muda.
    OpenStdin: true,
    StdinOnce: false,
    ExposedPorts: Object.fromEntries(Object.keys(ports).map((name) => [name, {}])),
    StopTimeout: SAVE_LIMIT_SECONDS,
    HostConfig: {
      Mounts: [{ Type: "bind", Source: resolve(dir), Target: "/server" }],
      PortBindings: ports,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges"],
      RestartPolicy: { Name: "unless-stopped" },
      // El registro del server está en su carpeta. Este es solo para lo que diga Java si no arranca.
      LogConfig: { Type: "local", Config: { "max-size": "10m", "max-file": "2" } },
    },
  };
}
