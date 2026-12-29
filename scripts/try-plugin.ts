// Prende un Paper descartable con el plugin recién compilado y mira que cargue y anote. No abre ningún puerto, y al terminar se borra todo.
// Antes hay que compilar el plugin: lo hace "npm run plugin:paper". Al correrlo aceptás el EULA de Minecraft para ese server.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAVEN_IMAGE } from "./docker.ts";
import { preparePaper } from "./paper.ts";

const TIMEOUT_MS = 5 * 60_000;

const dir = mkdtempSync(join(tmpdir(), "mc-panel-paper-"));
try {
  await preparePaper(dir);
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
  const args = ["run", "--rm", "-i", "-v", `${dir}:/server`, "-w", "/server", MAVEN_IMAGE, "java", "-Xmx1G", "-Dcom.mojang.eula.agree=true", "-jar", "paper.jar", "--nogui"];
  const server = spawn("docker", args, { stdio: ["pipe", "pipe", "inherit"], timeout: TIMEOUT_MS });
  let output = "";
  server.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
    if (/Done \(/.test(chunk)) server.stdin.write("stop\n");
  });
  return new Promise((resolve, reject) => server.once("error", reject).once("exit", (code) => (code === 0 ? resolve(output) : reject(new Error(`Paper terminó con ${code}:\n${output}`)))));
}
