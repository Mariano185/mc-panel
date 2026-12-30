import { ActionError, requireRunning, STATE_REASONS } from "./action-error.ts";
import { NoInput, NotConfirmed, type ServerContainer, ServerOff } from "./container.ts";
import { DockerDown } from "./docker.ts";
import type { MinecraftServer } from "./minecraft-server.ts";
import { type Sources, WatchedServer } from "./real-server.ts";

/** Un server de verdad que además se puede manejar: el que corre en un contenedor. */
export class ManagedServer extends WatchedServer implements MinecraftServer {
  readonly readOnly = false;
  readonly #container: ServerContainer;

  constructor(sources: Sources, container: ServerContainer) {
    super(sources);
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

  // Lo que sigue todavía no se puede hacer bien. Escrito en la consola, un `stop` apagaría sin avisar y Docker lo volvería a prender.
  start = () => notYet("prender");
  stop = () => notYet("apagar");
  restart = () => notYet("reiniciar");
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
  if (error instanceof DockerDown) return new ActionError("invalid_state", "Docker no contesta: el comando no se mandó.");
  if (error instanceof NotConfirmed) return new ActionError("invalid_state", "No se sabe si el server lo recibió: fijate en la consola antes de mandarlo de nuevo.");
  return error;
}

async function notYet(what: string): Promise<never> {
  throw new ActionError("invalid_state", `Con este server todavía no se puede ${what} desde el panel.`);
}
