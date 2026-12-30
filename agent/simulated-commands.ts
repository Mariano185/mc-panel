import { parseCommand } from "./console-command.ts";
import type { FromConsole, GameMode, Player } from "./minecraft-server.ts";
import { isPlayerName, sameName } from "./params.ts";
import type { SimulatedServer } from "./simulated-server.ts";

const MINUTE = 60 * 1000;

/** Lo que tiene a mano un comando: el server simulado, quién lo mandó, cómo contestar en la consola y lo que puede cambiar en el juego. */
export interface CommandContext {
  server: SimulatedServer;
  /** Lo que se anota si es una trampa. */
  from: FromConsole & { typed: string };
  reply: (text: string) => void;
  game: Game;
}

/**
 * Lo que cambian los comandos en el juego, sin revisar nada: eso lo hace cada comando. Las acciones del agente
 * no lo tocan: echar o banear mandan los mismos comandos que se pueden escribir en la consola.
 */
export interface Game {
  /** Lo saca del server. */
  disconnect(name: string): void;
  /** Le saca o le pone el ban al nombre. Si está conectado, banearlo lo saca. */
  setBanned(name: string, banned: boolean): void;
  /** La IP desde la que entró por última vez, si se sabe. */
  addressOf(name: string): string | undefined;
  /** Las IPs baneadas, con su motivo. */
  readonly bannedIps: ReadonlyMap<string, string>;
  /** Banea una IP y saca a los que estén conectados desde ahí. */
  banIp(address: string, reason: string): void;
  pardonIp(address: string): void;
  /** Prende o apaga la lista blanca. A los que están jugando no los echa. */
  setWhitelistEnabled(enabled: boolean): void;
  /** Suma o saca un nombre de la lista blanca, escrito como queda en ella. */
  setWhitelisted(name: string, listed: boolean): void;
}

/** Lo que se escribió después del nombre del comando. */
interface Input {
  words: string[];
  /** Desde la palabra `index` hasta el final, con sus espacios: el mensaje de `say` o el motivo de un ban. */
  from: (index: number) => string;
}

/** Contesta y hace lo que pide el comando. `false` si no lo entiende o le falta algo. */
type Answer = (input: Input, context: CommandContext) => Promise<boolean | void> | boolean | void;

const TIMES: Record<string, number> = { day: 1000, noon: 6000, night: 13000, midnight: 18000 };
const WEATHER: Record<string, string> = { clear: "clear", rain: "rain", thunder: "rain & thunder" };
const GAME_MODES: Record<GameMode, string> = { survival: "Survival Mode", creative: "Creative Mode", adventure: "Adventure Mode", spectator: "Spectator Mode" };

/** Lo que dice una tabla para una palabra escrita. Sin lo heredado: "constructor" no es un modo de juego. */
const lookUp = <T>(table: Record<string, T>, word = ""): T | undefined => (Object.hasOwn(table, word) ? table[word] : undefined);

/** Cómo muestra Minecraft un objeto: `minecraft:oak_log` es "Oak Log". */
const itemName = (id: string) => id.replace(/^minecraft:/, "").split("_").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");

/** Las IPs de la demo son todas IPv4. */
const isAddress = (text: string) => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(text);

/** En Minecraft los nombres no distinguen mayúsculas. */
const named = (players: Player[], name = "") => players.find((player) => sameName(player.name, name));
const online = async (server: SimulatedServer) => (await server.players()).filter((player) => player.status === "online");

async function changeOp({ server, reply, from }: CommandContext, given: boolean, target: string | undefined) {
  if (!target) return false;
  const player = named(await server.players(), target);
  if (!player) return reply("That player does not exist");
  if (server.ops.has(player.name) === given) return reply(`Nothing changed. The player ${given ? "already is" : "is not"} an operator`);
  reply(`Made ${player.name} ${given ? "a server operator" : "no longer a server operator"}`);
  server.setOp(player.name, given, from);
}

/** Los comandos que entiende el server simulado, con las mismas palabras que usa Minecraft para contestar. */
const ANSWERS: Record<string, Answer> = {
  list: async (_, { server, reply }) => {
    const [{ maxPlayers }, players] = await Promise.all([server.status(), online(server)]);
    reply(`There are ${players.length} of a max of ${maxPlayers} players online: ${players.map(({ name }) => name).join(", ")}`);
  },
  tps: async (_, { server, reply }) => {
    const [{ now }, samples] = await Promise.all([server.status(), server.recentMetrics()]);
    const average = (minutes: number) => {
      const recent = samples.filter(({ at, tps }) => at > now - minutes * MINUTE && tps !== null).map(({ tps }) => tps!);
      return recent.length === 0 ? 20 : recent.reduce((sum, tps) => sum + tps, 0) / recent.length;
    };
    reply(`TPS from last 1m, 5m, 15m: ${[1, 5, 15].map((minutes) => average(minutes).toFixed(1)).join(", ")}`);
  },
  say: ({ words, from }, { reply }) => words.length > 0 && reply(`[Server] ${from(0)}`),
  "save-all": (_, { reply }) => {
    reply("Saving the game (this may take a moment!)");
    reply("Saved the game");
  },
  time: ({ words: [what, value = ""] }, { reply }) => {
    const time = what === "set" ? (lookUp(TIMES, value) ?? (/^\d+$/.test(value) ? Number(value) : undefined)) : undefined;
    return time !== undefined && reply(`Set the time to ${time}`);
  },
  weather: ({ words: [kind] }, { reply }) => {
    const weather = lookUp(WEATHER, kind);
    return weather !== undefined && reply(`Set the weather to ${weather}`);
  },
  gamemode: async ({ words: [mode, target] }, { server, reply, from }) => {
    const modeName = lookUp(GAME_MODES, mode);
    if (!modeName || !target) return false;
    const players = await online(server);
    const targets = target === "@a" ? players : [named(players, target)].filter((player) => player !== undefined);
    if (targets.length === 0) return reply("No player was found");
    for (const { name } of targets) {
      reply(`Set ${name}'s game mode to ${modeName}`);
      server.setMode(name, mode as GameMode, from);
    }
  },
  give: async ({ words: [target, item, amount = "1"], from: rest }, { server, reply, from }) => {
    server.noteConsoleCheat({ command: "give", args: rest(0) }, from);
    const count = Number(amount);
    if (!item || !Number.isInteger(count) || count < 1) return false;
    const player = named(await online(server), target);
    reply(player ? `Gave ${count} [${itemName(item)}] to ${player.name}` : "No player was found");
  },
  op: ({ words: [target] }, context) => changeOp(context, true, target),
  deop: ({ words: [target] }, context) => changeOp(context, false, target),
  kick: async ({ words, from }, { server, reply, game }) => {
    if (words.length === 0) return false;
    const player = named(await online(server), words[0]);
    if (!player) return reply("No player was found");
    reply(`Kicked ${player.name}: ${words.length > 1 ? from(1) : "Kicked by an operator"}`);
    game.disconnect(player.name);
  },
  ban: async ({ words, from }, { server, reply, game }) => {
    if (words.length === 0) return false;
    const player = named(await server.players(), words[0]);
    if (!player) return reply("That player does not exist");
    if (player.status === "banned") return reply("Nothing changed. The player is already banned");
    reply(`Banned ${player.name}: ${words.length > 1 ? from(1) : "Banned by an operator"}`);
    game.setBanned(player.name, true);
  },
  // Como en Minecraft, acepta una IP o el nombre de alguien conectado.
  "ban-ip": async ({ words, from }, { server, reply, game }) => {
    if (words.length === 0) return false;
    const players = await online(server);
    const address = isAddress(words[0]!) ? words[0]! : game.addressOf(named(players, words[0])?.name ?? "");
    if (!address) return reply("Invalid IP address or unknown player");
    if (game.bannedIps.has(address)) return reply("Nothing changed. That IP is already banned");
    const affected = players.filter(({ name }) => game.addressOf(name) === address).map(({ name }) => name);
    const reason = words.length > 1 ? from(1) : "Banned by an operator";
    reply(`Banned IP ${address}: ${reason}`);
    if (affected.length > 0) reply(`This ban affects ${affected.length} player(s): ${affected.join(", ")}`);
    game.banIp(address, reason);
  },
  pardon: async ({ words: [name] }, { server, reply, game }) => {
    if (!name) return false;
    const player = named(await server.players(), name);
    if (!player) return reply("That player does not exist");
    if (player.status !== "banned") return reply("Nothing changed. The player isn't banned");
    reply(`Unbanned ${player.name}`);
    game.setBanned(player.name, false);
  },
  "pardon-ip": ({ words: [address] }, { reply, game }) => {
    if (!address) return false;
    if (!isAddress(address)) return reply("Invalid IP address");
    if (!game.bannedIps.has(address)) return reply("Nothing changed. That IP isn't banned");
    reply(`Unbanned IP ${address}`);
    game.pardonIp(address);
  },
  whitelist: async ({ words: [what, name] }, { server, reply, game }) => {
    const { enabled, names } = await server.whitelist();
    if (what === "on" || what === "off") {
      if (enabled === (what === "on")) return reply(`Whitelist is already turned ${what}`);
      game.setWhitelistEnabled(what === "on");
      return reply(`Whitelist is now turned ${what}`);
    }
    if (what === "list") return reply(names.length === 0 ? "There are no whitelisted players" : `There are ${names.length} whitelisted player(s): ${names.join(", ")}`);
    if ((what !== "add" && what !== "remove") || !name) return false;
    // Sirve cualquier nombre válido, aunque nunca haya entrado. Si ya jugó, queda escrito como él.
    if (!isPlayerName(name)) return reply("That player does not exist");
    const listed = names.find((other) => sameName(other, name));
    if (what === "add") {
      if (listed) return reply("Player is already whitelisted");
      const added = named(await server.players(), name)?.name ?? name;
      game.setWhitelisted(added, true);
      return reply(`Added ${added} to the whitelist`);
    }
    if (!listed) return reply("Player is not whitelisted");
    game.setWhitelisted(listed, false);
    reply(`Removed ${listed} from the whitelist`);
  },
  help: (_, { reply }) => reply(`Este server es simulado. Entiende: ${new Intl.ListFormat("es").format(Object.keys(ANSWERS))}.`),
  /** Solo existe en la demo, para ver cómo muestra el panel lo que sale mal. */
  simular: ({ from }, { server, reply }) => {
    switch (from(0)) {
      case "caida":
        return server.crash();
      case "arranque fallido":
        server.failNextStart();
        return server.crash();
      case "apagado trabado":
        server.hangNextStop();
        return reply("El próximo apagado no va a terminar.");
      default:
        return reply("Se puede simular: caida, arranque fallido, apagado trabado");
    }
  },
};

/** Lo que contesta el server simulado a un comando escrito en su consola. Lo que no entiende lo dice como Minecraft. */
export async function answerCommand(command: string, context: CommandContext): Promise<void> {
  const { name, rest } = parseCommand(command);
  const words = rest === "" ? [] : rest.split(/\s+/);
  const from = (index: number) => rest.replace(new RegExp(`^(?:\\S+\\s+){${index}}`), "");
  const answer = lookUp(ANSWERS, name);
  if (answer && (await answer({ words, from }, context)) !== false) return;
  // Como Minecraft, de lo largo muestra solo el final.
  const shown = command.length > 10 ? `...${command.slice(-10)}` : command;
  context.reply("Unknown or incomplete command. See below for error");
  context.reply(`${shown}<--[HERE]`);
}
