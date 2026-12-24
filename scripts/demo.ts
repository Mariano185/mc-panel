// Levanta el agente simulado y el panel juntos. Se corta con Ctrl+C.
import { spawn, type ChildProcess } from "node:child_process";
import { DEMO_PASSWORD_HASH } from "../src/lib/password.ts";

const env = {
  ...process.env,
  AGENT_MODE: "simulated",
  AGENT_SOCKET: "data/demo.sock",
  PANEL_PASSWORD_HASH: DEMO_PASSWORD_HASH,
  ASTRO_TELEMETRY_DISABLED: "1",
};
const run = (...args: string[]) => spawn(process.execPath, args, { env, stdio: "inherit" });

// Con --ignore-lock Astro se queda siempre en primer plano, también cuando lo corre un agente de IA.
const children: ChildProcess[] = [run("agent/main.ts"), run("node_modules/astro/bin/astro.mjs", "dev", "--ignore-lock")];

let stopping = false;
const stop = () => {
  stopping = true;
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
