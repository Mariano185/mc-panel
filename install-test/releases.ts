// Las versiones para probar la instalación: la recién armada en release/, otras inventadas a partir de ella y las publicadas en GitHub.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const REAL_VERSION = `v${(JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version}`;

const tar = (...args: string[]) => execFileSync("tar", args);

/** Un sitio como el de GitHub. Si no se dice otra, la última versión es la recién armada. */
export async function startReleases(host = "127.0.0.1", latest = REAL_VERSION) {
  const work = mkdtempSync(join(tmpdir(), "mc-panel-releases-"));
  cpSync("release", join(work, "download", REAL_VERSION), { recursive: true });
  const site = createServer((request, response) => {
    if (request.url === "/latest") return void response.writeHead(302, { location: `/tag/${latest}` }).end();
    const path = join(work, request.url!);
    if (!existsSync(path)) return void response.writeHead(404).end();
    response.end(readFileSync(path));
  });
  await new Promise<void>((done) => site.listen(0, host, done));
  return {
    url: `http://${host}:${(site.address() as AddressInfo).port}`,
    /** Publica la recién armada con otro número, después de cambiarle algo. `spoil` la rompe sin corregir su suma. */
    publish(version: string, { change = () => {}, spoil = false }: { change?: (dir: string) => void; spoil?: boolean } = {}) {
      const dir = join(work, `contenido-${version}`);
      mkdirSync(dir);
      tar("-xzf", `release/mc-panel-${REAL_VERSION}.tar.gz`, "-C", dir);
      writeFileSync(join(dir, "package.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(dir, "package.json"), "utf8")), version: version.slice(1) }));
      change(dir);
      const [folder, name] = [join(work, "download", version), `mc-panel-${version}.tar.gz`];
      mkdirSync(folder, { recursive: true });
      tar("-czf", join(folder, name), "-C", dir, ".");
      const sum = createHash("sha256").update(readFileSync(join(folder, name))).digest("hex");
      writeFileSync(join(folder, "SHA256SUMS"), `${sum}  ${name}\n`);
      if (spoil) tar("-czf", join(folder, name), "-C", dir, "package.json");
    },
    /** Baja una publicada de verdad, y devuelve dónde quedó su instalador. */
    async fetch(version: string): Promise<string> {
      const folder = join(work, "download", version);
      // Puede tener el mismo número que la recién armada.
      rmSync(folder, { recursive: true, force: true });
      mkdirSync(folder);
      for (const name of ["mc-panel.ts", `mc-panel-${version}.tar.gz`, "SHA256SUMS"]) {
        const response = await fetch(`https://github.com/Mariano185/mc-panel/releases/download/${version}/${name}`);
        if (!response.ok) throw new Error(`${name}: ${response.status}`);
        writeFileSync(join(folder, name), Buffer.from(await response.arrayBuffer()), { mode: 0o755 });
      }
      return join(folder, "mc-panel.ts");
    },
    close() {
      site.close();
      rmSync(work, { recursive: true, force: true });
    },
  };
}
