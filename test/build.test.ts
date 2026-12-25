import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DEMO_PASSWORD_HASH } from "../src/lib/password.ts";
import { runPanel } from "./panel.ts";

test("el panel compilado anda sin node_modules", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const path of ["dist", "package.json"]) cpSync(path, join(dir, path), { recursive: true });
  const panel = await runPanel({ PANEL_PASSWORD_HASH: DEMO_PASSWORD_HASH }, [join(dir, "dist/server/entry.mjs")]);
  t.after(panel.close);
  assert.ok(panel.url, panel.output());
  const login = await fetch(`${panel.url}/login`);
  assert.equal(login.status, 200, panel.output());
  const [style] = /\/_astro\/[^"]+\.css/.exec(await login.text()) ?? [];
  assert.ok(style);
  assert.equal((await fetch(`${panel.url}${style}`)).status, 200);
});
