import { ActionError, requireRunning, STATE_REASONS } from "./action-error.ts";
import { NoInput, NotConfirmed, type ServerContainer, ServerOff } from "./container.ts";
import type { ContainerOptions } from "./container-template.ts";
import { DockerDown } from "./docker.ts";
import type { MinecraftServer, ServerStatus } from "./minecraft-server.ts";
import { type Sources, WatchedServer } from "./real-server.ts";

/** Lo que se espera para saber cómo está antes de cambiarlo. Menos de lo que el panel espera al agente. */
const LOOK_LIMIT_MS = 3000;

/** Un server de verdad que además se puede manejar: el que corre en un contenedor. */
export class ManagedServer extends WatchedServer implements MinecraftServer {
  readonly readOnly = false;
  readonly #container: ServerContainer;
  readonly #options: () => Promise<ContainerOptions>;
  /** Si está haciendo un cambio. */
  #changing = false;

  /** `options` dice cómo crear el contenedor, si no existe. */
  constructor(sources: Sources, container: ServerContainer, options: () => Promise<ContainerOptions>) {
    super(sources);
    this.#options = options;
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

  stop = () => this.#shutDown(false);
  restart = () => this.#shutDown(true);

  #shutDown(restart: boolean) {
    return this.#alone(async () => {
      const { state, problem } = await this.#lookNow();
      // Si el juego no contesta o el apagado no termina, pedirlo es la forma de salir.
      if (problem !== "not_responding" && problem !== "stop_stuck") requireRunning(state);
      this.#followUp(restart ? this.#container.restart() : this.#container.stop(), `No se pudo ${restart ? "reiniciar" : "apagar"} el server.`);
      await this.look();
    });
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
