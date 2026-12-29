import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { askAgent } from "../src/lib/agent.ts";
import { addDemoAccounts, DEMO_OWNER } from "../src/lib/demo.ts";

/** Levanta un agente con esta configuración y el panel con las cuentas de la demo, hasta que se corta con Ctrl+C. */
export function runDemo(agentEnv: Record<string, string>, options: { lan?: boolean; dev?: boolean } = {}) {
  // Las cuentas empiezan de cero cada vez, y se borran al salir.
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-demo-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  const PANEL_ACCOUNTS = join(dir, "accounts.sqlite");
  const accounts = openAccounts(PANEL_ACCOUNTS);
  addDemoAccounts(accounts);
  accounts.close();

  const env = {
    ...process.env,
    ...agentEnv,
    AGENT_SOCKET: `data/demo-${process.pid}.sock`,
    HOST: options.lan ? "0.0.0.0" : "127.0.0.1",
    PANEL_ACCOUNTS,
    PANEL_DEMO: "true",
    ASTRO_TELEMETRY_DISABLED: "1",
  };
  const run = (...args: string[]) => spawn(process.execPath, args, { env, stdio: ["ignore", "inherit", "inherit"] });

  // Con --ignore-lock Astro se queda siempre en primer plano, también cuando lo corre un agente de IA.
  const panel = options.dev ? ["node_modules/astro/bin/astro.mjs", "dev", "--ignore-lock"] : ["scripts/start.ts"];
  const children: ChildProcess[] = [run("agent/main.ts"), run(...panel)];

  // Lo que se escribe en esta terminal va a la consola del server.
  process.env.AGENT_SOCKET = env.AGENT_SOCKET;
  const terminal = createInterface({ input: process.stdin });
  terminal.on("line", (command) => {
    if (command.trim()) askAgent("console.send", { command }, DEMO_OWNER).catch((error: Error) => console.error(error.message));
  });

  let stopping = false;
  const stop = () => {
    stopping = true;
    terminal.close();
    for (const child of children) child.kill("SIGTERM");
  };
  // También si se cierra la terminal, o si se insiste con Ctrl+C: recién al final se borra todo.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, stop);
  for (const child of children) {
    child.once("exit", (code) => {
      // Si uno se cae solo, cerramos el otro y avisamos con el código de salida.
      if (!stopping) process.exitCode = code ?? 1;
      stop();
    });
  }
}
