import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { send } from "./browser.ts";
import { startPanel } from "./panel.ts";

let panel: Awaited<ReturnType<typeof startPanel>>;
before(async () => void (panel = await startPanel()));
after(() => panel.close());

test("la política de contenido solo deja lo que sale del panel, sin excepciones para código en línea", async () => {
  for (const path of ["/login", "/servers/1", "/servers/1/consola", "/servers/1/graficos", "/cuentas", "/cuenta", "/nada"]) {
    const { body, headers: answer } = await send(panel.url + path, path === "/login" ? {} : { headers: { cookie: panel.cookie() } });
    const policy = String(answer["content-security-policy"]);
    const directives = Object.fromEntries(policy.split(";").map((part) => part.trim().split(/\s+(.*)/s, 2)));
    assert.deepEqual([directives["default-src"], directives["base-uri"], directives["frame-ancestors"], directives["form-action"]], ["'none'", "'none'", "'none'", "'self'"], path);
    for (const name of ["script-src", "style-src"]) assert.match(directives[name]!, /^('self'|'sha256-[\w+/=]+'|\s)+$/, `${path} ${name}`);
    assert.doesNotMatch(policy, /unsafe|\*|https?:|data:/, path);
    assert.doesNotMatch(body, /<[^>]+\s(style|on\w+)=/, path);
  }
});
