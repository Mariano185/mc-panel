import { ActionError, requireRunning, STATE_REASONS, Unconfirmed } from "./action-error.ts";
import type { CheatNote } from "./cheat-notes.ts";
import { ipBanTargets } from "./console-command.ts";
import { NoInput, NotConfirmed, type ServerContainer, ServerOff } from "./container.ts";
import type { ContainerOptions } from "./container-template.ts";
import { DockerDown } from "./docker.ts";
import { inTurn } from "./in-turn.ts";
import { canonicalAddress, isAddressBanned } from "./ip-bans.ts";
import { type MinecraftServer, type Shutdown, SHUTDOWN_NOTICE_SECONDS, type Whitelist } from "./minecraft-server.ts";
import { sameName } from "./params.ts";
import { banCommands, kickCommand, listedAs, unbanCommands, whitelistAddCommand, whitelistRemoveCommand, whitelistSwitchCommand } from "./player-commands.ts";
import { type Sources, WatchedServer } from "./real-server.ts";
import { SentCommands } from "./sent-commands.ts";
import type { Service } from "./service.ts";
import type { ShutdownOrder, ShutdownOrderFile } from "./shutdown-order.ts";

/** Lo que se espera para saber cómo está antes de cambiarlo. Menos de lo que el panel espera al agente. */
const LOOK_LIMIT_MS = 3000;
/** Lo que se demora una respuesta para que el estado esté al día. */
const ANSWER_LIMIT_MS = 300;

/** Lo que se espera para ver que un comando tuvo efecto, contando todo. Menos de lo que el panel espera al agente. */
const CONFIRM_LIMIT_MS = 4000;
/** Cada cuánto se mira si ya lo tuvo. */
const CONFIRM_EVERY_MS = 100;

/** Si en este tiempo no se pudo apagar y lo prendieron de nuevo, el pedido ya no vale. */
const ORDER_LIMIT_MS = 10 * 60_000;
/** Los arranques fallidos seguidos antes de dejar de intentar. */
const START_ATTEMPTS = 5;

/** Lo que se le puede hacer a su contenedor. */
type OwnContainer = Pick<ServerContainer, "look" | "start" | "stop" | "restart" | "giveUp" | "type">;

interface Settings {
  /** Cómo crear el contenedor, si no existe. */
  options: () => Promise<ContainerOptions>;
  /** Dónde se guarda un apagado pendiente. Sin esto, se pierde al reiniciar el agente. */
  orderFile?: ShutdownOrderFile;
  /** Lo que tienen los que juegan para terminar lo que estén haciendo. */
  noticeMs?: number;
  confirmMs?: number;
}

/** Un comando del juego, cómo se ve que tuvo efecto y qué tenía que pasar. */
interface Step<Now = void> {
  command: string;
  done: (now: Now) => boolean | Promise<boolean>;
  what: string;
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
  readonly #orderFile: ShutdownOrderFile | undefined;
  /** Lo que se pidió, hasta que se vea que Docker lo recibió. */
  #order: ShutdownOrder | null;
  /** Las veces que se había cortado solo la última vez que anduvo. */
  #restartsBefore = Infinity;
  /** Si Docker lo está prendiendo: la primera vez baja Java, y puede tardar. */
  #starting = false;
  /** Si Docker lo está apagando. */
  #closing = false;
  /** Si está haciendo un cambio. */
  #changing = false;
  readonly #confirmMs: number;
  /** Lo que se hace con los jugadores va de a uno: cada cosa se decide con lo que dejó la anterior. */
  readonly #tellingGame = inTurn();
  readonly #sent = new SentCommands();

  constructor(sources: Sources, container: OwnContainer, { options, orderFile, noticeMs = SHUTDOWN_NOTICE_SECONDS * 1000, confirmMs = CONFIRM_LIMIT_MS }: Settings) {
    super(sources);
    this.#options = options;
    this.#now = sources.now ?? Date.now;
    this.#noticeMs = noticeMs;
    this.#confirmMs = confirmMs;
    this.#orderFile = orderFile;
    this.#order = orderFile?.load() ?? null;
    this.#container = container;
  }

  async sendCommand(command: string, by?: string) {
    const { state, problem } = await this.status();
    if (problem === "docker_silent") throw explain(new DockerDown());
    requireRunning(state);
    ipBanTargets(command).forEach((target) => this.#checkIpBan(target));
    const forget = by && this.#sent.add(command, by, this.#now());
    try {
      await this.#container.type(command);
    } catch (error) {
      // Si no se sabe si llegó, puede que el plugin lo anote.
      if (error instanceof NotConfirmed) throw new Unconfirmed("No se sabe si el server lo recibió: fijate en la consola antes de mandarlo de nuevo.", [command]);
      if (forget) forget();
      throw explain(error);
    }
  }

  protected accountOf(note: CheatNote) {
    return this.#sent.accountOf(note);
  }

  /** La IP que comparten todos no se banea, tampoco desde la consola. `target` es una IP o un nombre. */
  #checkIpBan(target: string) {
    const address = canonicalAddress(target) ?? this.addressOf(target);
    if (!address) throw new ActionError("invalid_state", `No se sabe con qué IP entró ${target}, y puede ser la que comparten todos. Baneá solo el nombre.`);
    if (this.isShared(address)) throw new ActionError("invalid_state", "Esa es la IP de Docker, con la que el server ve a todos: banearla los dejaría afuera.");
  }

  /** Si se corta en cada intento de arrancar, deja de probar. Una caída después de haber andado empieza la cuenta de nuevo. */
  async #stopTrying() {
    const { state, restarts } = this.service!;
    const running = (await this.status()).state === "running";
    if (running || restarts < this.#restartsBefore) this.#restartsBefore = restarts;
    if (this.#closing || running || isOff(state)) return;
    if (restarts - this.#restartsBefore <= START_ATTEMPTS) return;
    // Si Docker no puede pararlo, se vuelve a pedir después de otros tantos intentos.
    this.#restartsBefore = restarts;
    this.#closing = true;
    this.#followUp(this.#container.giveUp().finally(() => (this.#closing = false)), "No se pudo dejar de intentar prender el server.");
    await super.look();
  }

  /** Contesta enseguida: cómo sigue lo cuenta el estado. */
  start = () =>
    this.#alone(async () => {
      const { state } = await this.#askDocker();
      const seen = await this.status();
      // Lo último que se vio puede ser de antes de que prendiera.
      if (this.#starting) throw new ActionError("invalid_state", STATE_REASONS.starting);
      if (!isOff(state) && seen.problem !== "start_failed") throw new ActionError("invalid_state", STATE_REASONS[seen.state === "stopped" ? "starting" : seen.state]);
      // Hasta que Docker lo prenda, sigue contando los intentos de antes.
      this.#restartsBefore = Infinity;
      this.#starting = true;
      this.#followUp(this.#container.start(this.#options).finally(() => (this.#starting = false)), "No se pudo prender el server.");
      await this.#lookSoon();
    });

  stop = () => this.#requestShutdown(false);
  restart = () => this.#requestShutdown(true);

  #requestShutdown(restart: boolean) {
    return this.#alone(async () => {
      // Por si alguien entró recién, o quedó un apagado sin hacer y se retoma ahora.
      await this.#lookSoon();
      const service = await this.#askDocker();
      if (this.shutdown) throw new ActionError("invalid_state", `El server ya está por ${this.shutdown.restart ? "reiniciarse" : "apagarse"}.`);
      const { state, problem, playersOnline } = await this.status();
      if (isOff(service.state)) throw new ServerOff();
      const closing = service.state === "deactivating";
      // Si el juego no contesta o el apagado no termina, pedirlo es la forma de salir. También si el que no termina es un `stop` escrito en el juego.
      if (problem !== "stop_stuck" && (closing || problem !== "not_responding")) requireRunning(closing ? "stopping" : state);
      this.#setOrder({ restart, run: service.startedAt!, at: this.#now() });
      await this.#carryOut(restart, playersOnline);
    });
  }

  async #carryOut(restart: boolean, playersOnline: number) {
    if (playersOnline > 0) this.#giveNotice(restart);
    else await this.#shutDown(restart);
  }

  #setOrder(order: ShutdownOrder | null) {
    this.#order = order;
    this.#orderFile?.save(order);
  }

  /** Mira cómo está. Si quedó un apagado sin hacer, porque se reinició el agente o Docker no contestó, lo retoma desde el aviso. */
  async look() {
    await super.look();
    await this.#stopTrying();
    const order = this.#order;
    if (!order || this.shutdown) return;
    const { state, startedAt } = this.service!;
    // Docker ya lo recibió, y lo termina solo.
    if (isOff(state) || state === "deactivating") return this.#setOrder(null);
    if (this.#closing || state === "activating") return;
    // Si volvió a prender mientras esperaba, ya se reinició. Apagarlo sigue pendiente, salvo que haya pasado mucho.
    if (startedAt !== order.run && (order.restart || this.#now() - order.at > ORDER_LIMIT_MS)) return this.#setOrder(null);
    const { playersOnline } = await this.status();
    void this.#carryOut(order.restart, playersOnline);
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
    this.#closing = true;
    const closed = (restart ? this.#container.restart() : this.#container.stop())
      .catch((error) => {
        // Si Docker no contesta, se vuelve a probar cuando conteste. Si dijo que no, no.
        if (!(error instanceof DockerDown)) this.#setOrder(null);
        throw error;
      })
      .finally(() => (this.#closing = false));
    this.#followUp(closed, `No se pudo ${restart ? "reiniciar" : "apagar"} el server.`);
    await this.#lookSoon();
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

  /** Cómo está en este momento, según Docker. Al juego no se le pregunta: si está colgado, tarda en saberse. */
  #askDocker(): Promise<Service> {
    return Promise.race([this.#container.look(), wait(LOOK_LIMIT_MS).then(() => Promise.reject(new DockerDown()))]);
  }

  /** Mira cómo está ahora, para que el estado ya lo diga, pero sin demorar la respuesta. */
  async #lookSoon() {
    await Promise.race([this.look().catch(() => {}), wait(ANSWER_LIMIT_MS)]);
  }

  /** Espera a que termine algo que puede tardar, y mira cómo quedó. */
  #followUp(work: Promise<void>, problem: string) {
    void work.catch((error: Error) => console.error(`${problem} ${error.message}`)).then(() => this.look()).catch(() => {});
  }

  kick = async (name: string, { reason }: { reason?: string } = {}) => {
    await this.#tellGame(() => {
      const before = this.target(name);
      const left = () => !this.target(name).online || this.target(name).since !== before.since;
      return [{ command: kickCommand(before, reason), done: left, what: `${name} haya salido` }];
    });
  };

  ban = async (name: string, options: { withIp: boolean; reason?: string }) => {
    const { confirmed, problem } = await this.#tellGame(() => {
      const { byName, byIp } = banCommands(this.target(name), options);
      const steps: Step[] = [{ command: byName, done: () => this.target(name).bannedAs.length > 0, what: `${name} haya quedado baneado` }];
      if (byIp) steps.push({ command: byIp.command, done: () => isAddressBanned(byIp.address, this.bannedIps), what: "su IP haya quedado baneada" });
      return steps;
    });
    return { withIp: confirmed[1] ?? false, problem };
  };

  unban = async (name: string) => {
    const { problem } = await this.#tellGame(() => {
      const { names, addresses } = unbanCommands(this.target(name));
      return [
        ...names.map(({ command, listed }) => ({ command, done: () => !this.target(name).bannedAs.includes(listed), what: `a ${listed} se le haya sacado el ban` })),
        ...addresses.map(({ command, address }) => ({ command, done: () => !isAddressBanned(address, this.bannedIps), what: "su IP haya quedado libre" })),
      ];
    });
    return { problem };
  };

  /** A los que están jugando no los echa. */
  setWhitelistEnabled = (enabled: boolean) =>
    this.#changeWhitelist((list) => ({
      command: whitelistSwitchCommand(list, enabled),
      done: (now) => now.enabled === enabled,
      what: `la lista blanca haya quedado ${enabled ? "prendida" : "apagada"}`,
    }));

  /** Sin cuentas de Mojang, el juego distingue a los jugadores también por las mayúsculas: si ya jugó, va como él lo escribe. */
  addToWhitelist = async (name: string) => {
    const known = (await this.players()).find((player) => sameName(player.name, name))?.name ?? name;
    await this.#changeWhitelist((list) => ({ command: whitelistAddCommand(list, known), done: (now) => listedAs(now, name) !== undefined, what: `${name} haya quedado en la lista blanca` }));
  };

  removeFromWhitelist = (name: string) =>
    this.#changeWhitelist((list) => ({ command: whitelistRemoveCommand(list, name), done: (now) => !now.names.includes(listedAs(list, name)!), what: `${name} haya salido de la lista blanca` }));

  async #changeWhitelist(change: (list: Whitelist) => Step<Whitelist>) {
    await this.#tellGame(async () => {
      const list = await this.whitelist();
      if (!list) throw new ActionError("invalid_state", "El agente no puede leer la lista blanca, así que no la cambia. En su registro dice por qué.");
      const { done, ...step } = change(list);
      return [{ ...step, done: async () => done((await this.whitelist())!) }];
    });
  }

  /**
   * Hace algo con los comandos del juego, y no con sus archivos, que el server puede pisar. Los manda y espera a ver que cada uno
   * haya tenido efecto. Falla si no lo tuvo ninguno; si fue solo alguno, dice cuáles y el problema.
   */
  #tellGame(plan: () => Step[] | Promise<Step[]>): Promise<{ confirmed: boolean[]; problem?: string }> {
    const limit = Date.now() + this.#confirmMs;
    const left = () => limit - Date.now();
    const read = () => Promise.all([this.readLog(), this.readPlayers()]).catch(() => {});
    return this.#tellingGame(async () => {
      await read();
      // Con su nombre completo: así, si un plugin tiene uno que se llama igual, lo hace el juego.
      const steps = (await plan()).map((step) => ({ ...step, command: `minecraft:${step.command}` }));
      // Sin tiempo para ver qué pasó, porque hubo que esperar a otro pedido, es mejor no mandarlo.
      if (left() < this.#confirmMs / 2) throw new ActionError("invalid_state", "El server está tardando demasiado: no se le pidió nada. Probá de nuevo en un momento.");
      const sent = await Promise.race([Promise.allSettled(steps.map(({ command }) => this.sendCommand(command))), wait(left())]);
      const unsent = steps.map((_, i) => (sent?.[i]?.status === "rejected" ? (sent[i].reason as Error) : null));
      /** Ninguno tuvo efecto. Los que pueden haberle llegado, los dice. */
      const nothing = (error: Error) => {
        const maybe = steps.filter((_, i) => !unsent[i] || unsent[i] instanceof Unconfirmed).map(({ command }) => command);
        return maybe.length > 0 ? new Unconfirmed(error.message, maybe) : error;
      };
      if (unsent.every(Boolean)) throw nothing(unsent[0]!);
      for (;;) {
        await read();
        const confirmed = await Promise.all(steps.map(({ done }) => done()));
        if (confirmed.every(Boolean)) return { confirmed };
        if (left() <= 0 || confirmed.every((done, i) => done || unsent[i])) {
          const failed = confirmed.indexOf(false);
          const problem = unsent[failed] ?? new Error(`No se pudo confirmar que ${steps[failed]!.what}. Fijate en la consola qué contestó el server.`);
          if (!confirmed.includes(true)) throw nothing(problem);
          return { confirmed, problem: `Se hizo solo una parte. ${problem.message}` };
        }
        await wait(CONFIRM_EVERY_MS);
      }
    });
  }
}

/** No lo cuenta como algo pendiente: si no queda nada más, el agente puede terminar. */
const wait = (ms: number) => new Promise<void>((resolve) => void setTimeout(resolve, ms).unref());

const isOff = (state: Service["state"]) => state === "inactive" || state === "failed";

/** Por qué no se pudo mandar, para quien lo pidió. */
function explain(error: unknown): unknown {
  if (error instanceof ServerOff) return new ActionError("invalid_state", STATE_REASONS.stopped);
  if (error instanceof NoInput) return new ActionError("invalid_state", "El contenedor de este server no deja escribirle en la consola. Hay que crearlo de nuevo.");
  if (error instanceof DockerDown) return new ActionError("invalid_state", "Docker no contesta: no se hizo nada.");
  return error;
}
