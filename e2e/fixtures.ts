import { test as base } from "@playwright/test";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { DEMO_PASSWORD_HASH } from "../src/lib/password.ts";
import { createSession, SESSION_COOKIE } from "../src/lib/session.ts";
import { startPanel } from "../test/panel.ts";

interface Fixtures {
  /** El server simulado de esta prueba. El tiempo no pasa solo: se avanza con `tick`. */
  server: SimulatedServer;
  panelUrl: string;
  /** Entra al panel sin pasar por la pantalla de login. */
  logIn: () => Promise<void>;
}

export const test = base.extend<Fixtures>({
  server: async ({}, use) => use(new SimulatedServer({ seed: 1 })),
  panelUrl: async ({ server }, use) => {
    const panel = await startPanel({ server });
    await use(panel.url);
    await panel.close();
  },
  baseURL: async ({ panelUrl }, use) => use(panelUrl),
  logIn: async ({ context, panelUrl }, use) =>
    use(() => context.addCookies([{ name: SESSION_COOKIE, value: createSession(DEMO_PASSWORD_HASH, Date.now()), url: panelUrl }])),
});

export { expect } from "@playwright/test";
