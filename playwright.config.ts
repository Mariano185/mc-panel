import { defineConfig, devices } from "@playwright/test";

/** Cada prueba levanta su propio panel compilado con un server simulado: ver `e2e/fixtures.ts`. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { ...devices["Desktop Chrome"], viewport: { width: 1360, height: 900 }, screenshot: "only-on-failure" },
});
