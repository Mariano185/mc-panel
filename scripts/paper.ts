import { createHash } from "node:crypto";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** La versión para la que se hace el plugin: la misma que en `plugin/pom.xml`. */
const PAPER = {
  url: "https://fill-data.papermc.io/v1/objects/4fe63c65668d856c61fb827bdeaaad4388b3ef42a5ee7be0b49bf7aebe0dc52d/paper-26.4.1-90.jar",
  sha256: "4fe63c65668d856c61fb827bdeaaad4388b3ef42a5ee7be0b49bf7aebe0dc52d",
};

/** Arma en una carpeta vacía un Paper con el plugin recién compilado, y un mundo chico para que arranque enseguida. */
export async function preparePaper(dir: string, properties: Record<string, string | number> = {}) {
  const jar = Buffer.from(await (await fetch(PAPER.url)).arrayBuffer());
  if (createHash("sha256").update(jar).digest("hex") !== PAPER.sha256) throw new Error("El Paper que se bajó no es el que se esperaba.");
  writeFileSync(join(dir, "paper.jar"), jar);
  const all = { "level-type": "flat", "view-distance": 2, "simulation-distance": 2, ...properties };
  writeFileSync(join(dir, "server.properties"), Object.entries(all).map(([name, value]) => `${name}=${value}\n`).join(""));
  mkdirSync(join(dir, "plugins"));
  cpSync("plugin/target/mc-panel-plugin.jar", join(dir, "plugins", "mc-panel-plugin.jar"));
}
