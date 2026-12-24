import { test as base } from "@playwright/test";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { DEMO_PASSWORD_HASH } from "../src/lib/password.ts";
import { createSession, SESSION_COOKIE } from "../src/lib/session.ts";
import { startPanel } from "../test/panel.ts";

/** Lo que se espera a que el panel escuche. */
const PANEL_START_MS = 45_000;

interface Fixtures {
  /** El server simulado de esta prueba. El tiempo no pasa solo: se avanza con `tick`. */
  server: SimulatedServer;
  panel: Awaited<ReturnType<typeof startPanel>>;
  /** Entra al panel sin pasar por la pantalla de login. */
  logIn: () => Promise<void>;
}

export const test = base.extend<Fixtures>({
  server: async ({}, use) => use(new SimulatedServer({ seed: 1 })),
  // Arrancar el panel tiene su propio límite, aparte del de la prueba: con la máquina cargada, levantar Node puede tardar.
  panel: [
    async ({ server }, use) => {
      const panel = await startPanel({ server, startTimeoutMs: PANEL_START_MS });
      await use(panel);
      await panel.close();
    },
    { timeout: PANEL_START_MS + 15_000 },
  ],
  baseURL: async ({ panel }, use) => use(panel.url),
  logIn: async ({ context, panel }, use) =>
    use(() => context.addCookies([{ name: SESSION_COOKIE, value: createSession(DEMO_PASSWORD_HASH, Date.now()), url: panel.url }])),
});

export { expect } from "@playwright/test";
