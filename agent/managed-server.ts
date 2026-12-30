import { ActionError, requireRunning, STATE_REASONS } from "./action-error.ts";
import { NoInput, NotConfirmed, type ServerContainer, ServerOff } from "./container.ts";
import type { ContainerOptions } from "./container-template.ts";
import { DockerDown } from "./docker.ts";
import { type MinecraftServer, type ServerStatus, type Shutdown, SHUTDOWN_NOTICE_SECONDS } from "./minecraft-server.ts";
import { type Sources, WatchedServer } from "./real-server.ts";

/** Lo que se espera para saber cómo está antes de cambiarlo. Menos de lo que el panel espera al agente. */
const LOOK_LIMIT_MS = 3000;

/** Lo que se le puede hacer a su contenedor. */
type OwnContainer = Pick<ServerContainer, "start" | "stop" | "restart" | "type">;

interface Settings {
  /** Cómo crear el contenedor, si no existe. */
  options: () => Promise<ContainerOptions>;
  /** Lo que tienen los que juegan para terminar lo que estén haciendo. */
  noticeMs?: number;
}

/** Un server de verdad que además se puede manejar: el que corre en un contenedor. */
export class ManagedServer extends WatchedServer implements MinecraftServer {
  readonly readOnly = false;
  readonly #container: OwnContainer;
  readonly #noticeMs: number;
  readonly #now: () => number;
  /** Lo que falta para apagarlo, después de avisar. */
  #waiting: NodeJS.Timeout | undefined;
  readonly #options: () => Promise<ContainerOptions>;
  /** Si está haciendo un cambio. */
  #changing = false;

  constructor(sources: Sources, container: OwnContainer, { options, noticeMs = SHUTDOWN_NOTICE_SECONDS * 1000 }: Settings) {
    super(sources);
    this.#options = options;
    this.#now = sources.now ?? Date.now;
    this.#noticeMs = noticeMs;
    this.#container = container;
  }

  async sendCommand(command: string) {
    const { state, problem } = await this.status();
    if (problem === "docker_silent") throw explain(new DockerDown());
    requireRunning(state);
    try {
      await this.#container.type(command);
    } catch (error) {
      throw explain(error);
    }
  }

  /** Contesta enseguida: cómo sigue lo cuenta el estado. */
  start = () =>
    this.#alone(async () => {
      const { state, problem } = await this.#lookNow();
      if (state !== "stopped" && problem !== "start_failed" && problem !== "stop_forced") throw new ActionError("invalid_state", STATE_REASONS[state]);
      this.#followUp(this.#container.start(this.#options), "No se pudo prender el server.");
      await this.look();
    });

  stop = () => this.#requestShutdown(false);
  restart = () => this.#requestShutdown(true);

  #requestShutdown(restart: boolean) {
    return this.#alone(async () => {
      if (this.shutdown) throw new ActionError("invalid_state", `El server ya está por ${this.shutdown.restart ? "reiniciarse" : "apagarse"}.`);
      const { state, problem, playersOnline } = await this.#lookNow();
      // Si el juego no contesta o el apagado no termina, pedirlo es la forma de salir.
      if (problem !== "not_responding" && problem !== "stop_stuck") requireRunning(state);
      if (playersOnline > 0) this.#giveNotice(restart);
      else await this.#shutDown(restart);
    });
  }

  /** Avisa a los que juegan y les da un rato. Si no se puede avisar se apaga igual, y el estado lo dice. */
  #giveNotice(restart: boolean) {
    const shutdown = { at: this.#now() + this.#noticeMs, restart, announced: true };
    this.#show(shutdown);
    this.#container.type(`say El server se ${restart ? "reinicia" : "apaga"} en ${SHUTDOWN_NOTICE_SECONDS} segundos.`).catch(() => {
      if (this.shutdown === shutdown) this.#show({ ...shutdown, announced: false });
    });
    this.#waiting = setTimeout(() => {
      this.#show(null);
      void this.#shutDown(restart);
    }, this.#noticeMs);
  }

  #show(shutdown: Shutdown | null) {
    this.shutdown = shutdown;
    this.tellStatus();
  }

  async #shutDown(restart: boolean) {
    this.#followUp(restart ? this.#container.restart() : this.#container.stop(), `No se pudo ${restart ? "reiniciar" : "apagar"} el server.`);
    // Para que el estado ya diga que se está apagando.
    await this.look().catch(() => {});
  }

  /** Deja de seguir el server. */
  close() {
    clearTimeout(this.#waiting);
    super.close();
  }

  /** De a un cambio por vez: dos pedidos a la vez hacen una sola cosa. */
  async #alone(change: () => Promise<void>) {
    if (this.#changing) throw new ActionError("invalid_state", "Justo se le está pidiendo otra cosa al server. Probá de nuevo en un momento.");
    this.#changing = true;
    try {
      await change();
    } catch (error) {
      throw explain(error);
    } finally {
      this.#changing = false;
    }
  }

  /** Cómo está en este momento, y no la última vez que se miró. */
  async #lookNow(): Promise<ServerStatus> {
    const late = new Promise<never>((_, reject) => setTimeout(() => reject(new DockerDown()), LOOK_LIMIT_MS).unref());
    await Promise.race([this.look(), late]);
    return this.status();
  }

  /** Espera a que termine algo que puede tardar, y mira cómo quedó. */
  #followUp(work: Promise<void>, problem: string) {
    void work.catch((error: Error) => console.error(`${problem} ${error.message}`)).then(() => this.look()).catch(() => {});
  }

  // Lo que sigue todavía no se puede hacer bien.
  kick = () => notYet("echar");
  ban = () => notYet("banear");
  unban = () => notYet("sacar un ban");
  setWhitelistEnabled = () => notYet("cambiar la lista blanca");
  addToWhitelist = () => notYet("cambiar la lista blanca");
  removeFromWhitelist = () => notYet("cambiar la lista blanca");
}

/** Por qué no se pudo mandar, para quien lo pidió. */
function explain(error: unknown): unknown {
  if (error instanceof ServerOff) return new ActionError("invalid_state", STATE_REASONS.stopped);
  if (error instanceof NoInput) return new ActionError("invalid_state", "El contenedor de este server no deja escribirle en la consola. Hay que crearlo de nuevo.");
  if (error instanceof DockerDown) return new ActionError("invalid_state", "Docker no contesta: no se hizo nada.");
  if (error instanceof NotConfirmed) return new ActionError("invalid_state", "No se sabe si el server lo recibió: fijate en la consola antes de mandarlo de nuevo.");
  return error;
}

async function notYet(what: string): Promise<never> {
  throw new ActionError("invalid_state", `Con este server todavía no se puede ${what} desde el panel.`);
}
