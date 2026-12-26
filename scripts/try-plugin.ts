// Prende un Paper descartable con el plugin recién compilado y mira que cargue y anote. No abre ningún puerto, y al terminar se borra todo.
// Antes hay que compilar el plugin: lo hace "npm run plugin:paper". Al correrlo aceptás el EULA de Minecraft para ese server.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** La versión para la que se hace el plugin: la misma que en `plugin/pom.xml`. */
const PAPER = {
  url: "https://fill-data.papermc.io/v1/objects/4fe63c65668d856c61fb827bdeaaad4388b3ef42a5ee7be0b49bf7aebe0dc52d/paper-26.4.1-90.jar",
  sha256: "4fe63c65668d856c61fb827bdeaaad4388b3ef42a5ee7be0b49bf7aebe0dc52d",
};
/** La misma imagen con la que se compila. */
const JAVA = /(?<= )maven:\S+/.exec(readFileSync("package.json", "utf8"))![0];
const TIMEOUT_MS = 5 * 60_000;

const dir = mkdtempSync(join(tmpdir(), "mc-panel-paper-"));
try {
  const jar = Buffer.from(await (await fetch(PAPER.url)).arrayBuffer());
  if (createHash("sha256").update(jar).digest("hex") !== PAPER.sha256) throw new Error("El Paper que se bajó no es el que se esperaba.");
  writeFileSync(join(dir, "paper.jar"), jar);
  // Un mundo vacío y chico, para que arranque enseguida.
  writeFileSync(join(dir, "server.properties"), "level-type=flat\nview-distance=2\nsimulation-distance=2\n");
  mkdirSync(join(dir, "plugins"));
  cpSync("plugin/target/mc-panel-plugin.jar", join(dir, "plugins", "mc-panel-plugin.jar"));

  const output = await run();
  const notes = readdirSync(join(dir, "plugins", "McPanel")).map((name) => readFileSync(join(dir, "plugins", "McPanel", name), "utf8")).join("");
  const errors = output.split("\n").filter((line) => /McPanel|mcpanel/.test(line) && /ERROR|WARN|Exception/.test(line));
  if (errors.length > 0) throw new Error(`El plugin se quejó:\n${errors.join("\n")}`);
  if (!/"type":"started"/.test(notes)) throw new Error(`No anotó que arrancó:\n${output}`);
  console.log(`El plugin cargó en Paper y anotó:\n${notes}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

/** Lo prende, y cuando termina de arrancar lo apaga. Devuelve todo lo que dijo. */
function run(): Promise<string> {
  const args = ["run", "--rm", "-i", "-v", `${dir}:/server`, "-w", "/server", JAVA, "java", "-Xmx1G", "-Dcom.mojang.eula.agree=true", "-jar", "paper.jar", "--nogui"];
  const server = spawn("docker", args, { stdio: ["pipe", "pipe", "inherit"], timeout: TIMEOUT_MS });
  let output = "";
  server.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
    if (/Done \(/.test(chunk)) server.stdin.write("stop\n");
  });
  return new Promise((resolve, reject) => server.once("error", reject).once("exit", (code) => (code === 0 ? resolve(output) : reject(new Error(`Paper terminó con ${code}:\n${output}`)))));
}
