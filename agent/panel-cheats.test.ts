import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { container, startFakeDocker } from "../test/fake-docker.ts";
import { CheatFiles } from "./cheat-files.ts";
import { ServerContainer } from "./container.ts";
import { ManagedServer } from "./managed-server.ts";
import type { Cheat, CheatPage } from "./minecraft-server.ts";

const SECOND = 1000;

/** Un server en un Docker de mentira. El plugin anota en su archivo, y la cuenta la pone el agente. */
async function play(t: TestContext) {
  const docker = await startFakeDocker(t);
  docker.container = container("prendido", { startedAt: Date.now() - 60 * SECOND });
  const plugin = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(plugin, { recursive: true, force: true }));
  const own = new ServerContainer({ socketPath: docker.socketPath, name: "server-de-prueba", timeoutMs: 300 });
  const server = new ManagedServer({
    service: () => own.look(),
    askGame: async () => ({ version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] }),
    cheatFiles: new CheatFiles(plugin),
  }, own, { options: async () => ({ dir: "/no-existe", port: 25999, rconPort: null, memory: "1G" }) });
  await server.look();
  const { socketPath } = await serve(t, server);
  let orders = 0;
  const id = (first: string, number: number) => `${first}0000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  let notes = 0;
  return {
    docker,
    send: async (account: string, command: string) => ask(socketPath, "console.send", { command }, account),
    order: () => id("2", ++orders),
    /** Lo que anota el plugin apenas llega un comando que puede no cambiar nada. */
    arrive: (typed: string, order: string) =>
      appendFileSync(join(plugin, "cheats-2026-12.jsonl"), `${JSON.stringify({ id: id("1", ++notes), at: Date.now(), type: "console", detail: { console: true, typed, order } })}\n`),
    /** Lo que anota cuando fue una trampa. Sin `order`, por RCON. */
    note: ({ order, typed, late = 0, ...line }: { order?: string; typed: string; late?: number; type?: string; player?: string; detail?: object }) => {
      const [command, ...args] = typed.split(" ");
      const text = { type: "command", ...line, detail: { command, args: args.join(" "), ...line.detail, console: true, typed, order } };
      appendFileSync(join(plugin, "cheats-2026-12.jsonl"), `${JSON.stringify({ id: id("1", ++notes), at: Date.now() + late, ...text })}\n`);
    },
    cheats: async () => {
      await server.readCheats();
      return ((await ask(socketPath, "cheats.page")).data as CheatPage).items;
    },
    names: async () => (await ask(socketPath, "cheats.players")).data as string[],
  };
}

const by = (cheats: Cheat[]) => cheats.map((cheat) => ("by" in cheat ? cheat.by : undefined));

test("un comando de trampa mandado desde el panel aparece una sola vez, con la cuenta", async (t) => {
  const { send, note, order, cheats, names } = await play(t);
  assert.equal((await send("TintaRoja", "/give Lunita22 diamond 3 ")).ok, true);
  note({ typed: "give Lunita22 diamond 3", order: order() });
  const [{ id, at, ...cheat }, ...others] = (await cheats()) as [Cheat, ...Cheat[]];
  assert.deepEqual(cheat, { kind: "command", command: "give", args: "Lunita22 diamond 3", console: true, typed: "give Lunita22 diamond 3", by: "TintaRoja" });
  assert.deepEqual(others, []);
  assert.deepEqual(await names(), ["TintaRoja"]);
});

test("dos cuentas que mandan lo mismo a la vez quedan cada una con la suya", async (t) => {
  const { docker, send, note, order, cheats } = await play(t);
  docker.inputDelayMs = 20;
  await Promise.all([send("TintaRoja", "give @a diamond"), send("MateAmargo", "give @a diamond")]);
  note({ typed: "give @a diamond", order: order() });
  note({ typed: "give @a diamond", order: order() });
  assert.deepEqual(by(await cheats()).sort(), ["MateAmargo", "TintaRoja"]);
});

test("el op y el creativo dados desde el panel también llevan la cuenta, aunque sean para varios", async (t) => {
  const { send, note, order, cheats } = await play(t);
  await send("TintaRoja", "op Lunita22");
  await send("MateAmargo", "gamemode creative @a");
  const [op, mode] = [order(), order()];
  for (const player of ["Lunita22", "ElZorro"]) note({ type: "mode", player, detail: { mode: "creative" }, typed: "gamemode creative @a", order: mode });
  note({ type: "op", player: "Lunita22", detail: { given: true }, typed: "op Lunita22", order: op });
  assert.deepEqual((await cheats()).map((cheat) => [cheat.player, cheat.kind, "by" in cheat && cheat.by]), [
    ["Lunita22", "mode", "MateAmargo"], ["ElZorro", "mode", "MateAmargo"], ["Lunita22", "op", "TintaRoja"],
  ]);
});

test("un comando que no cambió nada no se queda con lo que otra cuenta manda después", async (t) => {
  const { send, note, arrive, order, cheats } = await play(t);
  const command = "gamemode creative Lunita22";
  // Lunita22 no estaba conectado.
  await send("TintaRoja", command);
  arrive(command, order());
  await send("MateAmargo", command);
  const second = order();
  arrive(command, second);
  note({ type: "mode", player: "Lunita22", detail: { mode: "creative" }, typed: command, order: second });
  assert.deepEqual(by(await cheats()), ["MateAmargo"]);
  // Tampoco con lo que escribe otro en la consola, por fuera del panel.
  note({ type: "mode", player: "Lunita22", detail: { mode: "creative" }, typed: command, order: order() });
  assert.deepEqual(by(await cheats()), ["MateAmargo", undefined]);
});

test("lo que no salió del panel no se le carga a ninguna cuenta", async (t) => {
  const { docker, send, note, order, cheats } = await play(t);
  await send("TintaRoja", "give @a diamond");
  // Por RCON, otro comando, uno de antes de mandarlo y uno de mucho después.
  note({ typed: "give @a diamond" });
  note({ typed: "give @a emerald", order: order() });
  note({ typed: "give @a diamond", order: order(), late: -60 * SECOND });
  note({ typed: "give @a diamond", order: order(), late: 5 * 60 * SECOND });
  assert.deepEqual(by(await cheats()), [undefined, undefined, undefined, undefined]);

  // Este no llegó al server.
  await docker.close();
  assert.equal((await send("MateAmargo", "give @a stone")).ok, false);
  note({ typed: "give @a stone", order: order() });
  assert.equal(by(await cheats()).at(-1), undefined);
});

test("si no se sabe si el comando llegó, y llegó, lleva la cuenta", async (t) => {
  const { docker, send, note, order, cheats } = await play(t);
  docker.inputDelayMs = 5000;
  assert.match((await send("TintaRoja", "give @a diamond")).error.message, /No se sabe si el server lo recibió/);
  note({ typed: "give @a diamond", order: order() });
  assert.deepEqual(by(await cheats()), ["TintaRoja"]);
});
