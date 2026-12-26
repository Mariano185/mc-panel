import { expect, test as base } from "@playwright/test";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { startPanel } from "../test/panel.ts";

/** Lo que se espera a que el panel escuche. */
const PANEL_START_MS = 45_000;

interface Fixtures {
  /** El server simulado de esta prueba. El tiempo no pasa solo: se avanza con `tick`. */
  server: SimulatedServer;
  panel: Awaited<ReturnType<typeof startPanel>>;
  /** Entra al panel sin pasar por la pantalla de login. */
  logIn: (now?: number) => Promise<void>;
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
  // La política de contenido frena sin romper nada a la vista, así que cada prueba mira que no haya frenado algo.
  context: async ({ context }, use) => {
    const blocked: string[] = [];
    context.on("console", (message) => /Content Security Policy/i.test(message.text()) && blocked.push(message.text()));
    await use(context);
    expect(blocked).toEqual([]);
  },
  baseURL: async ({ panel }, use) => use(panel.url),
  logIn: async ({ context, panel }, use) =>
    use((now) => {
      const [name, value] = panel.cookie(now).split("=") as [string, string];
      return context.addCookies([{ name, value, url: panel.url }]);
    }),
});

export { expect } from "@playwright/test";
