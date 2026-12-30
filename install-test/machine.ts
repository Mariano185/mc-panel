// Máquinas descartables con systemd, para instalar de verdad y poder reiniciarlas. Son contenedores con todos los permisos
// del Docker con root que trae la máquina de CI: no hay que correrlas en otra.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const IMAGE = "mc-panel-maquina";
const NETWORK = "mc-panel-maquinas";
/** La dirección de la máquina que prueba, como la ven las otras. */
export const OUTSIDE = "10.77.0.1";

const execute = promisify(execFile);
export const docker = async (...args: string[]) => (await execute("docker", args, { maxBuffer: 2 ** 26 })).stdout.trim();

export async function prepareMachines() {
  await docker("build", "--quiet", "--tag", IMAGE, "install-test");
  await docker("network", "create", "--subnet", "10.77.0.0/24", "--gateway", OUTSIDE, NETWORK);
  return () => docker("network", "rm", NETWORK);
}

export interface Machine {
  name: string;
  ip: string;
  /** Corre un script como lo haría alguien sentado ahí, y devuelve cómo terminó. */
  try: (script: string, user?: string) => Promise<{ code: number; output: string }>;
  /** Lo mismo, pero falla si el script falla. */
  run: (script: string, user?: string) => Promise<string>;
  put: (from: string, to: string) => Promise<string>;
  /** La apaga y la prende. */
  reboot: () => Promise<void>;
  remove: () => Promise<string>;
}

/** `env` es para todo lo que se corra ahí. */
export async function startMachine(name: string, ip: string, env: Record<string, string>): Promise<Machine> {
  // /home va en un volumen: Docker adentro de Docker no puede guardar sus capas sobre las del otro.
  await docker("run", "--detach", "--name", name, "--hostname", name, "--network", NETWORK, "--ip", ip, "--privileged", "--cgroupns=private",
    "--tmpfs", "/run", "--tmpfs", "/run/lock", "--volume", "/home", "--volume", "/lib/modules:/lib/modules:ro", IMAGE);
  const isReady = () => docker("exec", name, "systemctl", "is-system-running", "--wait").then(() => true, (error: { stdout: string }) => error.stdout.trim() === "degraded");
  const waitUntilReady = async () => {
    for (let i = 0; i < 60; i++) {
      if (await isReady()) return;
      await sleep(1000);
    }
    throw new Error(`${name} no terminó de arrancar: ${await docker("exec", name, "systemctl", "list-jobs").catch(String)}`);
  };
  await waitUntilReady();
  const variables = Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
  const machine: Machine = {
    name, ip,
    try: (script, user = "root") => {
      const shell = user === "root" ? ["bash", "-c"] : ["runuser", "-l", user, "-c"];
      return execute("docker", ["exec", "--workdir", "/srv", ...variables, name, ...shell, `set -e\n${script}`], { maxBuffer: 2 ** 26 }).then(
        ({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }),
        ({ code, stdout, stderr }) => ({ code: code as number, output: `${stdout}${stderr}` }),
      );
    },
    run: async (script, user) => {
      const { code, output } = await machine.try(script, user);
      if (code !== 0) throw new Error(`Falló en ${name}:\n${script}\n${output}\nLo último del registro:\n${(await machine.try("journalctl --lines 40 --no-pager --output cat")).output}`);
      return output.trim();
    },
    put: (from, to) => docker("cp", from, `${name}:${to}`),
    reboot: async () => {
      await docker("restart", "--time", "700", name);
      await waitUntilReady();
    },
    remove: () => docker("rm", "--force", "--volumes", name),
  };
  return machine;
}

/** Los pasos de una guía, como están escritos: los comandos y lo que se dice justo antes. Con un título, solo los de esa parte. */
export function stepsOf(guide: string, title?: string): { said: string; script: string }[] {
  const text = readFileSync(guide, "utf8");
  const part = title === undefined ? text : text.split(/^## /m).find((each) => each.startsWith(title));
  if (part === undefined) throw new Error(`En ${guide} no hay una parte "${title}"`);
  return [...part.matchAll(/([^]*?)```bash\n([^]*?)```/g)].map(([, said, script]) => ({ said: said!, script: script! }));
}

/** Hace una parte de la guía para preparar la máquina, con el usuario que dice cada paso. */
export async function followGuide(machine: Machine, title: string) {
  for (const { said, script } of stepsOf("docs/docker.md", title)) await machine.run(script, /Como (ese usuario|`minecraft`)[^.]*:\s*$/.test(said) ? "minecraft" : "root");
}
