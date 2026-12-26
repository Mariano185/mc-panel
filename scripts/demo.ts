// Levanta el agente simulado y el panel compilado juntos. Se corta con Ctrl+C.
//   --lan  deja abrirla desde otro equipo de la red
//   --dev  usa el panel sin compilar, que se recarga al cambiar el código
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { askAgent } from "../src/lib/agent.ts";
import { addDemoAccounts } from "../src/lib/demo.ts";
import { DEMO_PASSWORD_HASH } from "../src/lib/password.ts";

const { values: options } = parseArgs({ options: { lan: { type: "boolean" }, dev: { type: "boolean" } } });
if (options.lan && options.dev) {
  // Sin compilar, Astro entrega cualquier archivo del proyecto a quien se lo pida.
  console.error("--dev es solo para esta máquina: no se puede usar con --lan.");
  process.exit(1);
}

// Las cuentas empiezan de cero cada vez, y se borran al salir.
const dir = mkdtempSync(join(tmpdir(), "mc-panel-demo-"));
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
const PANEL_ACCOUNTS = join(dir, "accounts.sqlite");
const accounts = openAccounts(PANEL_ACCOUNTS);
addDemoAccounts(accounts);
accounts.close();

const env = {
  ...process.env,
  AGENT_MODE: "simulated",
  AGENT_READ_ONLY: "false",
  AGENT_SOCKET: `data/demo-${process.pid}.sock`,
  HOST: options.lan ? "0.0.0.0" : "127.0.0.1",
  PANEL_ACCOUNTS,
  PANEL_DEMO: "true",
  PANEL_PASSWORD_HASH: DEMO_PASSWORD_HASH,
  ASTRO_TELEMETRY_DISABLED: "1",
};
const run = (...args: string[]) => spawn(process.execPath, args, { env, stdio: ["ignore", "inherit", "inherit"] });

// Con --ignore-lock Astro se queda siempre en primer plano, también cuando lo corre un agente de IA.
const panel = options.dev ? ["node_modules/astro/bin/astro.mjs", "dev", "--ignore-lock"] : ["scripts/start.ts"];
const children: ChildProcess[] = [run("agent/main.ts"), run(...panel)];

// Lo que se escribe en esta terminal va a la consola del server simulado.
process.env.AGENT_SOCKET = env.AGENT_SOCKET;
const terminal = createInterface({ input: process.stdin });
terminal.on("line", (command) => {
  if (command.trim()) askAgent("console.send", { command }).catch((error: Error) => console.error(error.message));
});
console.log("Para ver qué muestra el panel cuando algo sale mal, escribí acá: simular caida, simular arranque fallido o simular apagado trabado.");

let stopping = false;
const stop = () => {
  stopping = true;
  terminal.close();
  for (const child of children) child.kill("SIGTERM");
};
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stop);
for (const child of children) {
  child.once("exit", (code) => {
    // Si uno se cae solo, cerramos el otro y avisamos con el código de salida.
    if (!stopping) process.exitCode = code ?? 1;
    stop();
  });
}
