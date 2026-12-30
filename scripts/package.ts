// Arma los archivos de una versión en release/: el panel compilado listo para usar, el comando que lo instala, el plugin y las sumas.
// Antes hay que compilar todo: lo hace "npm run package".
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

const OUT = "release";
/** Lo que corre en la máquina del server. Los tests y los ejemplos no viajan. */
const FILES = [
  "package.json", "LICENSE", "dist", "systemd",
  "scripts/start.ts", "scripts/admin-link.ts", "scripts/check-agent.ts", "scripts/check-docker.ts", "scripts/mc-panel.ts",
  ...globSync("src/lib/*.ts"),
  ...globSync("agent/*.ts").filter((path) => !path.endsWith(".test.ts")),
];

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const archive = `mc-panel-v${version}.tar.gz`;

const staging = mkdtempSync(join(tmpdir(), "mc-panel-"));
try {
  for (const path of FILES) {
    mkdirSync(dirname(join(staging, path)), { recursive: true });
    cpSync(path, join(staging, path), { recursive: true });
  }
  writeFileSync(join(staging, "LICENCIAS-DE-TERCEROS.txt"), thirdPartyLicenses());
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT);
  // Sin el usuario ni los permisos de quien lo arma.
  execFileSync("tar", ["--sort=name", "--owner=0", "--group=0", "--numeric-owner", "--mode=u=rwX,go=rX", "-czf", join(OUT, archive), "-C", staging, "."]);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
cpSync("scripts/mc-panel.ts", join(OUT, "mc-panel.ts"));
cpSync("plugin/target/mc-panel-plugin.jar", join(OUT, "mc-panel-plugin.jar"));

const sum = (name: string) => createHash("sha256").update(readFileSync(join(OUT, name))).digest("hex");
writeFileSync(join(OUT, "SHA256SUMS"), [archive, "mc-panel.ts", "mc-panel-plugin.jar"].map((name) => `${sum(name)}  ${name}\n`).join(""));
console.log(readdirSync(OUT).map((name) => join(OUT, name)).join("\n"));

/** El panel compilado lleva adentro código de otros, que pide que viaje también su licencia. */
function thirdPartyLicenses(): string {
  const listed = execFileSync("npm", ["ls", "--omit=dev", "--all", "--parseable"], { encoding: "utf8" });
  return listed.split("\n").filter((path) => path.includes("node_modules") && existsSync(path)).flatMap((path) => {
    const texts = readdirSync(path).filter((name) => /^(licen[cs]e|copying|notice)/i.test(name)).map((name) => readFileSync(join(path, name), "utf8").trim());
    const { name = basename(path), version } = JSON.parse(readFileSync(join(path, "package.json"), "utf8")) as { name?: string; version?: string };
    return texts.length === 0 ? [] : [`=== ${name} ${version}\n\n${texts.join("\n\n")}\n`];
  }).join("\n");
}
