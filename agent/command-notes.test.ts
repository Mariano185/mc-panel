import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { History } from "./history.ts";
import type { ActivityItem, PanelAction } from "./minecraft-server.ts";
import { SimulatedServer } from "./simulated-server.ts";

/** Un agente que anota en una base de verdad lo que se hace desde el panel. */
async function agentWith(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  const history = History.open(join(dir, "history.sqlite"));
  let id = 0;
  class Recorder extends SimulatedServer {
    override recordAction(action: PanelAction) {
      history.addActivity({ id: ++id, at: Date.now(), ...action });
      super.recordAction(action);
    }
  }
  t.after(() => (history.close(), rmSync(dir, { recursive: true, force: true })));
  const { socketPath } = await serve(t, new Recorder({ seed: 1 }));
  return {
    socketPath,
    /** Cómo quedó anotado un comando, mandado por el socket. */
    note: async (command: string) => {
      assert.equal((await ask(socketPath, "console.send", { command }, "TintaRoja")).ok, true, command);
      const { id: _, at, ...note } = history.activity().next().value!;
      return note as Omit<ActivityItem, "id" | "at">;
    },
    page: async () => (await ask(socketPath, "activity.page", { commands: true, kind: "commands" })).data.items.filter(({ by }: ActivityItem) => by === "TintaRoja") as ActivityItem[],
    /** Todo lo que hay escrito en el disco, tal cual. */
    onDisk: () => readdirSync(dir).map((file) => readFileSync(join(dir, file), "latin1")).join(""),
  };
}

test("cada comando queda con la cuenta que lo mandó, solo si el server lo aceptó", async (t) => {
  const { note, page, socketPath } = await agentWith(t);
  assert.deepEqual(await note("  /time set day "), { kind: "command", by: "TintaRoja", command: "/time set day" });
  assert.deepEqual(await note("say hola  <b>a todos</b>"), { kind: "command", by: "TintaRoja", command: "say hola  <b>a todos</b>" });
  assert.equal((await ask(socketPath, "console.send", { command: "say hola\nstop" })).ok, false);
  // Una IP no sale del agente, tampoco si alguien la escribe.
  assert.equal((await note("ban-ip 203.0.113.7 molesta")).command, "ban-ip (IP oculta) molesta");
  assert.equal((await page()).length, 3);
  // Un stop escrito es apagar, y lo ven todos.
  assert.deepEqual(await note("stop"), { kind: "stop", by: "TintaRoja" });
  assert.equal((await ask(socketPath, "console.send", { command: "say ya no" }, "TintaRoja")).ok, true);
  assert.equal((await page()).length, 4);
});

test("de un comando que puede llevar una contraseña se anota que se usó, y nada más", async (t) => {
  const said: string[] = [];
  for (const method of ["log", "info", "warn", "error"] as const) t.mock.method(console, method, (...args: unknown[]) => void said.push(args.map(String).join(" ")));
  const { note, onDisk } = await agentWith(t);
  for (const [command, name] of [
    ["authme register Lunita22 clave_Secreta", "authme"], ["/AuthMe:AuthMe changepassword Lunita22 clave_Secreta", "authme"], ["//login clave_Secreta", "login"], ["/.login clave_Secreta", "login"],
    ["changepassword clave_Secreta", "changepassword"], ["execute as @a at @s run authme:login clave_Secreta", "login"], ["execute as run run register clave_Secreta", "register"],
    ["sudo Lunita22 login clave_Secreta", "login"], ["essentials:sudo Lunita22 c:/register clave_Secreta", "register"], ["return run totp clave_Secreta", "totp"],
    ["login: clave_Secreta", "login"], ["mi.plugin:login clave_Secreta", "login"], ["sudo -s Lunita22 login clave_Secreta", "login"], ["say ./login clave_Secreta", "login"], ["tell Lunita22 /register clave_Secreta", "register"],
  ] as const) {
    assert.deepEqual(await note(command), { kind: "command", by: "TintaRoja", command: name, secret: true }, command);
  }
  // Los que solo se parecen se anotan enteros.
  for (const command of ["say login a las 5", "give Lunita22 paper[custom_name=login]", "tell Lunita22 pass", "loginfo"]) assert.deepEqual(await note(command), { kind: "command", by: "TintaRoja", command });
  assert.match(onDisk(), /loginfo/);
  assert.doesNotMatch(onDisk(), /clave_Secreta/);
  assert.doesNotMatch(said.join("\n"), /clave_Secreta/);
});
