import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { addDemoAccounts, DEMO_OWNER, DEMO_PASSWORD } from "../src/lib/demo.ts";
import { startAgent, type Agent } from "../agent/agent.ts";
import { SHUTDOWN_NOTICE_SECONDS, type AnyServer } from "../agent/minecraft-server.ts";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { codeAt, stepAt } from "../src/lib/totp.ts";
import { send, submit } from "./browser.ts";
import { SESSION_COOKIE } from "../src/lib/cookies.ts";
import { createSession } from "../src/lib/session.ts";

/** Deja pasar segundos en el server simulado. */
export function wait(server: SimulatedServer, seconds: number) {
  for (let i = 0; i < seconds; i++) server.tick();
}

/** Apaga y deja pasar la espera que hay cuando alguien está jugando. */
export async function stopServer(server: SimulatedServer) {
  await server.stop();
  wait(server, SHUTDOWN_NOTICE_SECONDS);
}

/** Deja el server sin nadie jugando. */
export async function kickEveryone(server: SimulatedServer) {
  for (const { name, status } of await server.players()) if (status === "online") await server.kick(name);
}

const START_TIMEOUT_MS = 15_000;

/** Corre el panel compilado, o la demo, hasta que escucha o hasta que termina sin haber arrancado. */
export async function runPanel(env: Record<string, string | undefined>, args = ["scripts/start.ts"], startTimeoutMs = START_TIMEOUT_MS) {
  const child = spawn(process.execPath, args, {
    env: { ...process.env, HOST: "127.0.0.1", PORT: "0", PANEL_ACCOUNTS: ":memory:", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
  let output = "";
  const url = await new Promise<string | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`El panel no arrancó:\n${output}`));
    }, startTimeoutMs);
    const finish = (value: string | null) => {
      clearTimeout(timer);
      resolve(value);
    };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8").on("data", (chunk: string) => {
        output += chunk;
        const listening = /https?:\/\/[^\s/]+:\d+/.exec(output);
        if (listening) finish(listening[0]);
      });
    }
    void exited.then(() => finish(null));
  });
  return {
    url,
    output: () => output,
    exited,
    close: async () => {
      child.kill("SIGTERM");
      await exited;
    },
  };
}

/** El panel compilado con un agente simulado propio y las cuentas de la demo, o sin ninguna. */
export async function startPanel(options: { server?: AnyServer; env?: Record<string, string>; startTimeoutMs?: number; noAccounts?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "mc-panel-"));
  const socketPath = join(dir, "agent.sock");
  const accounts = join(dir, "accounts.sqlite");
  const db = openAccounts(accounts);
  if (!options.noAccounts) addDemoAccounts(db);
  const server = options.server ?? new SimulatedServer({ seed: 1 });
  let agent: Agent | null = await startAgent({ server, socketPath });
  const stopAgent = async () => {
    await agent?.close();
    agent = null;
  };
  const env: Record<string, string> = { AGENT_SOCKET: socketPath, PANEL_ACCOUNTS: accounts, PANEL_DEMO: "true", ...options.env };
  const start = async () => {
    const panel = await runPanel(env, undefined, options.startTimeoutMs);
    if (!panel.url) throw new Error(`El panel no arrancó:\n${panel.output()}`);
    return { ...panel, url: panel.url };
  };
  let panel = await start();
  return {
    /** Cambia si se reinicia. */
    get url() {
      return panel.url;
    },
    restart: async () => {
      await panel.close();
      panel = await start();
    },
    /** Dónde está la base de cuentas de este panel. */
    accounts,
    /** La cookie de quien entró en ese momento, sin pasar por la pantalla de login. */
    cookie: (now = Date.now(), name = DEMO_OWNER) => `${env.PANEL_URL ? "__Host-" : ""}${SESSION_COOKIE.name}=${createSession(db, accountId(db, name), "Un navegador", now)}`,
    stopAgent,
    /** Vuelve a levantar el agente, con el mismo server o con otro. */
    startAgent: async (next: AnyServer = server) => void (agent = await startAgent({ server: next, socketPath })),
    close: async () => {
      await panel.close();
      await stopAgent();
      db.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

const accountId = (db: DatabaseSync, name: string) => (db.prepare("SELECT id FROM accounts WHERE name = ?").get(name) as { id: number }).id;

/** Activa el código de esa sesión desde Mi cuenta, como con una app, y devuelve su clave. */
export async function turnOnCode(url: string, cookie: string, password = DEMO_PASSWORD): Promise<string> {
  const headers = { cookie };
  const { headers: { location } } = await submit(`${url}/cuenta`, { accion: "empezar-codigo", current: password }, { headers });
  const key = /<code[^>]*>([A-Z2-7 ]+)</.exec((await send(url + location, { headers })).body)![1]!.replaceAll(" ", "");
  const { status } = await submit(`${url}/cuenta`, { accion: "activar-codigo", code: codeAt(key, stepAt(Date.now())) }, { headers });
  if (status !== 303) throw new Error(`No se activó el código: ${status}`);
  return key;
}

/** Todo lo que hay guardado en una base de cuentas. */
export function everythingIn(path: string): string {
  const db = new DatabaseSync(path, { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
  const rows = tables.map(({ name }) => db.prepare(`SELECT * FROM ${name}`).all());
  db.close();
  return JSON.stringify(rows);
}
