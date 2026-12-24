import assert from "node:assert/strict";
import { test } from "node:test";
import { isRiskyCommand } from "./risky-commands.ts";

test("reconoce los comandos que pueden hacer daño", () => {
  for (const command of ["stop", "/stop", "STOP", "minecraft:stop", "op MateAmargo", "ban-ip 203.0.113.7", "whitelist on", "execute as @a run kill @s", "execute at @p run execute as @a run clear"]) {
    assert.equal(isRiskyCommand(command), true, command);
  }
});

test("deja pasar los comandos comunes", () => {
  for (const command of ["list", "tps", "say stop", "say no hagan run kill", "save-all", "time set day", "stopwatch"]) {
    assert.equal(isRiskyCommand(command), false, command);
  }
});
