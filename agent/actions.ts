import { ActionError } from "./action-error.ts";
import { METRICS_RANGES, type MinecraftServer } from "./minecraft-server.ts";
import { flag, line, oneOf, params, playerName } from "./params.ts";
import { isRiskyCommand } from "./risky-commands.ts";

function action<P, R>(check: (value: unknown) => P, run: (server: MinecraftServer, params: P) => Promise<R>) {
  return { check, handle: async (server: MinecraftServer, value: unknown) => run(server, check(value)) };
}

/** La lista cerrada: el agente no hace nada que no esté acá. */
export const actions = {
  "server.status": action(params({}), (server) => server.status()),
  "server.start": action(params({}), (server) => server.start()),
  "server.stop": action(params({}), (server) => server.stop()),
  "server.restart": action(params({}), (server) => server.restart()),

  "console.history": action(params({}), (server) => server.consoleHistory()),
  "console.send": action(params({ command: line(256), confirmed: flag }), (server, { command, confirmed }) => {
    if (isRiskyCommand(command) && !confirmed) {
      throw new ActionError("needs_confirmation", "Este comando puede afectar a los que están jugando.");
    }
    return server.sendCommand(command);
  }),

  "players.list": action(params({}), (server) => server.players()),
  "players.kick": action(params({ name: playerName }), (server, { name }) => server.kick(name)),
  "players.ban": action(params({ name: playerName, withIp: flag }), (server, { name, withIp = false }) => server.ban(name, { withIp })),
  "players.unban": action(params({ name: playerName }), (server, { name }) => server.unban(name)),

  "whitelist.get": action(params({}), (server) => server.whitelist()),
  "whitelist.enable": action(params({ confirmed: flag }), async (server, { confirmed }) => {
    const { names } = await server.whitelist();
    if (names.length === 0 && !confirmed) {
      throw new ActionError("needs_confirmation", "La lista blanca está vacía: si la prendés así, no entra nadie.");
    }
    return server.setWhitelistEnabled(true);
  }),
  "whitelist.disable": action(params({}), (server) => server.setWhitelistEnabled(false)),
  "whitelist.add": action(params({ name: playerName }), (server, { name }) => server.addToWhitelist(name)),
  "whitelist.remove": action(params({ name: playerName }), (server, { name }) => server.removeFromWhitelist(name)),

  "activity.list": action(params({}), (server) => server.activity()),

  "metrics.history": action(params({ range: oneOf(METRICS_RANGES) }), (server, { range }) => server.metricsHistory(range)),
};

export type ActionName = keyof typeof actions;
export type ActionResult<A extends ActionName> = Awaited<ReturnType<(typeof actions)[A]["handle"]>>;

type Optional<T> = { [K in keyof T]: undefined extends T[K] ? K : never }[keyof T];
type Input<T> = Omit<T, Optional<T>> & Partial<Pick<T, Optional<T>>>;
export type ActionParams<A extends ActionName> = Input<ReturnType<(typeof actions)[A]["check"]>>;
