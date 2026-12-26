import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConsoleLine, ServerStatus } from "../agent/minecraft-server.ts";
import { applyEvent, type Live } from "../src/lib/live.ts";

test("en el navegador, las líneas de RCON tampoco desplazan a las demás", () => {
  let live: Live = { connection: "live", snapshot: { status: {} as ServerStatus, players: [], console: [], activity: [], cheats: [], metrics: [], whitelist: null } };
  let id = 1;
  const line = (kind: ConsoleLine["kind"]): ConsoleLine => ({ id: id++, at: id, kind, text: `${kind} ${id}` });
  for (let i = 0; i < 500; i++) live = applyEvent(live, { type: "console", line: line("chat") });
  for (let i = 0; i < 1000; i++) live = applyEvent(live, { type: "console", line: line("rcon") });
  live = applyEvent(live, { type: "console", line: line("join") });
  const lines = live.snapshot!.console;
  assert.equal(lines.filter(({ kind }) => kind !== "rcon").length, 500);
  assert.equal(lines.filter(({ kind }) => kind === "rcon").length, 100);
  assert.equal(lines.at(-1)!.kind, "join");
  assert.equal(lines[0]!.text, "chat 3");
});
