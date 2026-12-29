import { ActionError } from "./action-error.ts";
import type { ServerContainer } from "./container.ts";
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
    await this.#container.type(command);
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

async function notYet(what: string): Promise<never> {
  throw new ActionError("invalid_state", `Con este server todavía no se puede ${what} desde el panel.`);
}
