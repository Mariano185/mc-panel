import { readdir, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { canonicalAddress } from "./ip-bans.ts";
import type { Player, Whitelist } from "./minecraft-server.ts";
import { nameKey } from "./params.ts";
import { isSeenName } from "./server-log.ts";
import { DEFAULT_PLAYER_SETTINGS, parsePlayerSettings, type PlayerSettings } from "./server-properties.ts";
import { WatchedFile, type WatchOptions } from "./watched-file.ts";

/** Los números de un jugador, como los muestra el panel. */
export type PlayerStats = Pick<Player, "playedMinutes" | "deaths" | "walkedMeters" | "mobKills">;

/** Alguien que jugó alguna vez. */
export interface PlayedPlayer {
  name: string;
  /** Cuándo se guardaron sus datos por última vez: si no está conectado, cuándo se fue. */
  lastSeen: number;
  stats: PlayerStats;
}

/** Alguien que no puede entrar, aunque nunca haya jugado. */
export interface NameBan {
  name: string;
  /** Cuándo lo banearon. */
  at: number;
}

/** Una IP que no puede entrar. No sale del agente: solo se dice si es la de un jugador. */
export interface BannedIp {
  address: string;
  reason: string;
}

/** Lo que los archivos del server dicen de los jugadores. */
export interface PlayerRecords {
  played: PlayedPlayer[];
  bans: NameBan[];
  bannedIps: BannedIp[];
  /** null si nunca se pudo leer. */
  whitelist: Whitelist | null;
}

export const NO_RECORDS: PlayerRecords = { played: [], bans: [], bannedIps: [], whitelist: null };

/** Un jugador como figura en una lista del server. */
interface Listed {
  id: string;
  name: string;
}

interface Expiring {
  /** null si es para siempre. */
  expires: number | null;
}

interface ListedBan extends Listed, Expiring {
  at: number | null;
}

/** Mira en la carpeta del server quiénes jugaron, sus números, los bans y la lista blanca. Solo lee, y solo lo que cambió. */
export class PlayerFiles {
  readonly #dir: string;
  readonly #options: WatchOptions;
  readonly #settings: WatchedFile<PlayerSettings>;
  readonly #names: WatchedFile<Listed[]>;
  readonly #bans: WatchedFile<ListedBan[]>;
  readonly #bannedIps: WatchedFile<(BannedIp & Expiring)[]>;
  readonly #whitelisted: WatchedFile<Listed[]>;
  /** Las estadísticas de cada jugador, por la ruta de su archivo. */
  #stats = new Map<string, WatchedFile<PlayerStats>>();
  /** Cuándo se guardaron los datos de los que no tienen estadísticas. */
  readonly #savedAt = new Map<string, number>();
  /** Los archivos de cada jugador en cada carpeta, la última vez que se pudo mirar, y si ahora se puede. */
  readonly #folders = new Map<string, { files: Map<string, string>; readable: boolean }>();
  #warnedAboutWorld = false;
  /** De cuántos ya se avisó que no se sabe el nombre. */
  #unnamed = 0;

  constructor(dir: string, options: WatchOptions = {}) {
    this.#dir = dir;
    this.#options = options;
    this.#settings = new WatchedFile(join(dir, "server.properties"), { parse: parsePlayerSettings, missing: DEFAULT_PLAYER_SETTINGS, ...options });
    this.#names = new WatchedFile(join(dir, "usercache.json"), { parse: parseNames, missing: [], ...options });
    this.#bans = new WatchedFile(join(dir, "banned-players.json"), { parse: parseBans, missing: [], ...options });
    this.#bannedIps = new WatchedFile(join(dir, "banned-ips.json"), { parse: parseIpBans, missing: [], ...options });
    this.#whitelisted = new WatchedFile(join(dir, "whitelist.json"), { parse: parseWhitelist, missing: [], ...options });
  }

  /** `now`: la hora con la que se decide si un ban ya venció. */
  async read(now: number): Promise<PlayerRecords> {
    const { world, whitelistEnabled } = (await this.#settings.look()).value ?? DEFAULT_PLAYER_SETTINGS;
    const whitelisted = (await this.#whitelisted.look()).value;
    const bans = await this.#bans.look();
    const remembered = namesById((await this.#names.look()).value);
    // Si el server ya no recuerda el nombre de alguien, puede estar en la lista de baneados o en la lista blanca.
    const names = new Map([...namesById(whitelisted), ...namesById(bans.value), ...remembered]);
    // Un mismo nombre puede tener más de un UUID: queda el que jugó último, que es el que se ve en el juego.
    const played = new Map<string, PlayedPlayer>();
    for (const player of await this.#played(this.#worldFolder(world), names)) {
      const key = nameKey(player.name);
      if (player.lastSeen > (played.get(key)?.lastSeen ?? -Infinity)) played.set(key, player);
    }
    return {
      played: [...played.values()],
      bans: (bans.value ?? []).filter(inForce(now)).map(({ id, name, at }) => ({ name: remembered.get(id) ?? name, at: at ?? bans.writtenAt ?? now })),
      bannedIps: ((await this.#bannedIps.look()).value ?? []).filter(inForce(now)),
      whitelist: whitelistEnabled !== null && whitelisted ? { enabled: whitelistEnabled, names: [...new Set(whitelisted.map(({ name }) => name))] } : null,
    };
  }

  /**
   * El nombre del mundo sale de un archivo: solo vale si queda adentro de la carpeta del server. Mira cómo está escrita la ruta,
   * no adónde lleva: los enlaces simbólicos se siguen a propósito, porque el mundo puede estar en otro disco.
   */
  #worldFolder(world: string): string | null {
    const folder = resolve(this.#dir, world);
    if (folder.startsWith(resolve(this.#dir) + sep) && !/\p{Cc}/u.test(world)) return folder;
    if (!this.#warnedAboutWorld) this.#options.warn?.("El mundo no está adentro de la carpeta del server: no se leen las estadísticas de los jugadores.");
    this.#warnedAboutWorld = true;
    return null;
  }

  /**
   * Los que entraron alguna vez: el server les guardó las estadísticas o, al menos, dónde estaban.
   * Un nombre anotado no alcanza: también queda si alguien lo escribió en un comando.
   */
  async #played(world: string | null, names: Map<string, string>): Promise<PlayedPlayer[]> {
    if (!world) return [];
    const { files: stats, readable } = await this.#filesById(join(world, "players", "stats"), ".json");
    const { files: saves } = await this.#filesById(join(world, "players", "data"), ".dat");
    const watched = new Map<string, WatchedFile<PlayerStats>>();
    const played: PlayedPlayer[] = [];
    const ids = [...new Set([...stats.keys(), ...saves.keys()])];
    this.#warnAboutUnnamed(ids.filter((id) => !names.has(id)).length);
    for (const id of ids) {
      const name = names.get(id);
      if (!name) continue;
      const path = stats.get(id);
      if (!path) {
        // De ese archivo solo importa la fecha. Si no se deja mirar, por ejemplo porque justo el server lo está cambiando por otro, vale la de antes.
        const lastSeen = await stat(saves.get(id)!).then(({ mtimeMs }) => Math.round(mtimeMs)).catch(() => this.#savedAt.get(id));
        if (lastSeen === undefined) continue;
        this.#savedAt.set(id, lastSeen);
        played.push({ name, lastSeen, stats: NO_STATS });
        continue;
      }
      const file = this.#stats.get(path) ?? new WatchedFile(path, { parse: parseStats, missing: NO_STATS, ...this.#options });
      watched.set(path, file);
      // Si la carpeta no se deja mirar, sus archivos tampoco: alcanza con el aviso de la carpeta.
      const { value, writtenAt } = readable ? await file.look() : file.last;
      // Sin fecha, nunca se pudo ni mirar: no se sabe cuándo jugó.
      if (writtenAt !== null) played.push({ name, lastSeen: writtenAt, stats: value ?? NO_STATS });
    }
    this.#stats = watched;
    return played;
  }

  /**
   * Los archivos de una carpeta que se llaman como un UUID, por UUID. Si la carpeta no está, ninguno.
   * Si no se deja mirar, avisa una vez y valen los de la última vez.
   */
  async #filesById(folder: string, extension: string) {
    const before = this.#folders.get(folder);
    let now;
    try {
      now = { files: await listById(folder, extension), readable: true };
    } catch (error) {
      if (before?.readable !== false) this.#options.warn?.(`No se puede mirar la carpeta ${folder} (${(error as NodeJS.ErrnoException).code}). Sigue valiendo lo último que se vio.`);
      now = { files: before?.files ?? new Map<string, string>(), readable: false };
    }
    this.#folders.set(folder, now);
    return now;
  }

  #warnAboutUnnamed(count: number) {
    if (count > this.#unnamed) this.#options.warn?.(`El server no recuerda el nombre de ${count === 1 ? "1 jugador" : `${count} jugadores`}: no se muestran en el panel.`);
    this.#unnamed = count;
  }
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function listById(folder: string, extension: string): Promise<Map<string, string>> {
  const files = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const ids = files.filter((file) => file.endsWith(extension)).map((file) => file.slice(0, -extension.length));
  return new Map(ids.filter((id) => UUID.test(id)).map((id) => [id.toLowerCase(), join(folder, id + extension)]));
}

/** Una fecha como las escribe el server: `2026-01-31 18:30:00 +0000`. */
function parseDate(text: unknown): number | null {
  const parts = typeof text === "string" ? /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/.exec(text) : null;
  const at = parts ? Date.parse(`${parts[1]}T${parts[2]}${parts[3]}:${parts[4]}`) : NaN;
  return Number.isNaN(at) ? null : at;
}

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

/** Las listas del server son JSON con un objeto por renglón. Lo que no es un objeto no se tiene en cuenta. */
function parseList(text: string): Fields[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error("No es una lista.");
  return list.filter(isObject);
}

/** Quién es, o nada si su nombre no puede ser de un jugador. */
function parseListed({ name, uuid }: Fields): Listed[] {
  return isSeenName(name) ? [{ id: String(uuid).toLowerCase(), name }] : [];
}

/** Los nombres que el server recuerda, del más viejo al más nuevo: puede haber más de uno para el mismo jugador. */
function parseNames(text: string): Listed[] {
  // Cada uno vence un mes después de la última vez que el server lo usó.
  const age = ({ expiresOn }: Fields) => parseDate(expiresOn) ?? 0;
  return parseList(text).sort((a, b) => age(a) - age(b)).flatMap(parseListed);
}

const parseWhitelist = (text: string): Listed[] => parseList(text).flatMap(parseListed);

const parseBans = (text: string): ListedBan[] =>
  parseList(text).flatMap((ban) => parseListed(ban).map((player) => ({ ...player, at: parseDate(ban.created), expires: parseDate(ban.expires) })));

const parseIpBans = (text: string): (BannedIp & Expiring)[] =>
  parseList(text).flatMap(({ ip, reason, expires }) => {
    const address = typeof ip === "string" ? canonicalAddress(ip) : null;
    return address ? [{ address, reason: typeof reason === "string" ? reason : "", expires: parseDate(expires) }] : [];
  });

const namesById = (list: Listed[] | null) => new Map(list?.map(({ id, name }) => [id, name]));

const inForce = (now: number) => ({ expires }: Expiring) => expires === null || expires > now;

export const NO_STATS: PlayerStats = { playedMinutes: 0, deaths: 0, walkedMeters: 0, mobKills: 0 };

const TICKS_PER_MINUTE = 20 * 60;
const CM_PER_METER = 100;
/** Lo que suma la distancia: caminar, correr, agacharse, nadar y andar en bote. */
const WALKED = ["walk_one_cm", "sprint_one_cm", "crouch_one_cm", "swim_one_cm", "boat_one_cm"];

/** Los números que hay dentro de un archivo de estadísticas. El server no escribe una hasta que pasa por primera vez: si falta, es cero. */
function parseStats(text: string): PlayerStats {
  const file: unknown = JSON.parse(text);
  if (!isObject(file) || !isObject(file.stats)) throw new Error("No son las estadísticas de un jugador.");
  const custom = isObject(file.stats["minecraft:custom"]) ? file.stats["minecraft:custom"] : {};
  const value = (name: string) => {
    const number = custom[`minecraft:${name}`];
    return Number.isFinite(number) && Number(number) > 0 ? Number(number) : 0;
  };
  return {
    playedMinutes: Math.floor(value("play_time") / TICKS_PER_MINUTE),
    deaths: value("deaths"),
    walkedMeters: Math.round(WALKED.reduce((sum, name) => sum + value(name), 0) / CM_PER_METER),
    mobKills: value("mob_kills"),
  };
}
