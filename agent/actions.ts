import { ActionError, Unconfirmed } from "./action-error.ts";
import { ACTIVITY_FILTERS, type AnyServer, CHEAT_FILTERS, HISTORY_RANGES, type MinecraftServer, type Outcome, type PanelAction, type ReadableServer } from "./minecraft-server.ts";
import { consoleCommand, powerCommand, reason } from "./console-command.ts";
import { commandToNote } from "./server-log.ts";
import { accountName, flag, itemId, oneOf, optional, params, playerName, seenName } from "./params.ts";

type ParamsCheck<P> = (value: unknown) => P;

/** Una acción que solo mira. */
function reads<P, R>(check: ParamsCheck<P>, run: (server: ReadableServer, params: P) => Promise<R>) {
  return { changes: false, check, handle: async (server: AnyServer, value: unknown) => run(server, check(value)) };
}

/**
 * Una acción que cambia algo. En solo lectura no llega ni a revisar los parámetros. `describe` dice cómo queda en la bitácora:
 * se anota recién cuando el server la aceptó, a nombre de la cuenta que la pidió. Si la hizo a medias se anota igual, y falla diciendo qué faltó.
 * Si no se sabe si la hizo, se anotan los comandos que se mandaron: así, si tuvo efecto después, se sabe quién fue.
 */
function changes<P, R extends Outcome | void>(check: ParamsCheck<P>, run: (server: MinecraftServer, params: P, by: string) => Promise<R>, describe: (params: P, result: R) => Omit<PanelAction, "by"> | null = () => null) {
  return {
    changes: true,
    check,
    handle: async (server: AnyServer, value: unknown, account?: unknown) => {
      if (server.readOnly) throw new ActionError("read_only", "El agente está en solo lectura: puede mirar el server, pero no cambiar nada.");
      const by = accountName(account);
      const params = check(value);
      const result = await run(server, params, by).catch((error) => {
        if (error instanceof Unconfirmed) for (const command of error.commands) server.recordAction({ kind: "command", ...commandToNote(command), by });
        throw error;
      });
      const action = describe(params, result);
      if (action) server.recordAction({ ...action, by });
      if (result?.problem) throw new ActionError("invalid_state", result.problem);
    },
  };
}

/** La lista cerrada: el agente no hace nada que no esté acá. Cada una declara si mira o cambia. */
export const actions = {
  "server.status": reads(params({}), (server) => server.status()),
  "server.start": changes(params({}), (server) => server.start(), () => ({ kind: "start" })),
  "server.stop": changes(params({}), (server) => server.stop(), () => ({ kind: "stop" })),
  "server.restart": changes(params({}), (server) => server.restart(), () => ({ kind: "restart" })),

  "console.history": reads(params({}), (server) => server.consoleHistory()),
  // Se manda sin confirmación: quien escribe un comando ya sabe lo que hace.
  "console.send": changes(params({ command: consoleCommand }), (server, { command }, by) => {
    const power = powerCommand(command);
    if (power === "stop") return server.stop({ command });
    if (power === "restart") return server.restart({ command });
    return server.sendCommand(command, by);
  }, ({ command }) => {
    const power = powerCommand(command);
    return power ? { kind: power } : { kind: "command", ...commandToNote(command) };
  }),

  "players.list": reads(params({}), (server) => server.players()),
  "players.kick": changes(params({ name: playerName, reason }), (server, { name, reason }) => server.kick(name, { reason }),
    ({ name }) => ({ kind: "kick", player: name })),
  "players.ban": changes(params({ name: playerName, withIp: flag, reason }), (server, { name, withIp = false, reason }) =>
    server.ban(name, { withIp, reason }), ({ name }, { withIp }) => ({ kind: "ban", player: name, ...(withIp && { withIp }) })),
  "players.unban": changes(params({ name: playerName }), (server, { name }) => server.unban(name), ({ name }) => ({ kind: "unban", player: name })),

  "whitelist.get": reads(params({}), (server) => server.whitelist()),
  // Vacía deja a todos afuera: se puede, pero solo si quien la prende ya lo sabe. Desde la consola se prende sin preguntar.
  "whitelist.enable": changes(params({ confirmed: flag }), async (server, { confirmed }) => {
    const whitelist = await server.whitelist();
    if (whitelist && !whitelist.enabled && whitelist.names.length === 0 && !confirmed) {
      throw new ActionError("needs_confirmation", "La lista blanca está vacía: si la prendés así, no entra nadie.");
    }
    return server.setWhitelistEnabled(true);
  }, () => ({ kind: "whitelist_on" })),
  "whitelist.disable": changes(params({}), (server) => server.setWhitelistEnabled(false), () => ({ kind: "whitelist_off" })),
  "whitelist.add": changes(params({ name: playerName }), (server, { name }) => server.addToWhitelist(name), ({ name }) => ({ kind: "whitelist_add", player: name })),
  "whitelist.remove": changes(params({ name: playerName }), (server, { name }) => server.removeFromWhitelist(name), ({ name }) => ({ kind: "whitelist_remove", player: name })),

  "activity.list": reads(params({ commands: flag }), (server, { commands }) => server.activity(commands)),
  "activity.page": reads(params({ before: optional(itemId), player: optional(seenName), kind: optional(oneOf(ACTIVITY_FILTERS)), commands: flag }), (server, query) => server.activityPage(query)),
  "activity.players": reads(params({ commands: flag }), (server, { commands }) => server.activityPlayers(commands)),

  "cheats.list": reads(params({}), (server) => server.cheats()),
  "cheats.page": reads(params({ before: optional(itemId), player: optional(seenName), kind: optional(oneOf(CHEAT_FILTERS)) }), (server, query) =>
    server.cheatPage(query)),
  "cheats.players": reads(params({}), (server) => server.cheatPlayers()),

  "metrics.recent": reads(params({}), (server) => server.recentMetrics()),
  "metrics.history": reads(params({ range: oneOf(HISTORY_RANGES) }), (server, { range }) => server.metricsHistory(range)),
};

export type ActionName = keyof typeof actions;
export type ActionResult<A extends ActionName> = Awaited<ReturnType<(typeof actions)[A]["handle"]>>;

type Optional<T> = { [K in keyof T]: undefined extends T[K] ? K : never }[keyof T];
type Input<T> = Omit<T, Optional<T>> & Partial<Pick<T, Optional<T>>>;
export type ActionParams<A extends ActionName> = Input<ReturnType<(typeof actions)[A]["check"]>>;
