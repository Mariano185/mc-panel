import { SimulatedServer } from "../agent/simulated-server.ts";
import { DEMO_PASSWORD_HASH } from "../src/lib/password.ts";
import { createSession, SESSION_COOKIE, SESSION_SECONDS } from "../src/lib/session.ts";
import { expect, test } from "./fixtures.ts";

const wait = (server: SimulatedServer, seconds: number) => {
  for (let i = 0; i < seconds; i++) server.tick();
};

test("los cambios del server se ven sin recargar", async ({ page, server, logIn }) => {
  await logIn();
  await page.goto("/");
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Prendido");
  await server.stop();
  await expect(title).toHaveText("Guardando el mundo…", { timeout: 1000 });
  wait(server, 10);
  await expect(title).toHaveText("Apagado");
});

test("una caída y los problemas se leen con su motivo", async ({ page, server, logIn }) => {
  await logIn();
  await page.goto("/");
  await expect(page.getByText("Se cayó")).toBeHidden();
  server.crash();
  await expect(page.getByText("Se cayó y está volviendo a prender.")).toBeVisible();
  wait(server, 10);
  await expect(page.getByText("Se cayó y volvió a prender.")).toBeVisible();

  server.hangNextStop();
  await server.stop();
  wait(server, 10);
  await expect(page.getByRole("heading", { name: "Con problemas" })).toBeVisible();
  await expect(page.getByText("El apagado no termina.")).toBeVisible();
  await server.stop();
  wait(server, 10);
  server.failNextStart();
  await server.start();
  wait(server, 10);
  await expect(page.getByText("El server no logra arrancar.")).toBeVisible();
});

test("si se corta el agente avisa, y se recupera solo", async ({ page, panel, logIn }) => {
  await logIn();
  await page.goto("/");
  const notice = page.getByText("El agente no responde");
  await expect(page.getByText("Modo demo")).toBeVisible();
  await expect(notice).toBeHidden();
  await panel.stopAgent();
  await expect(notice).toBeVisible();
  const restarted = new SimulatedServer({ seed: 2 });
  await restarted.stop();
  await panel.startAgent(restarted);
  await expect(notice).toBeHidden();
  await expect(page.getByRole("heading", { name: "Guardando el mundo…" })).toBeVisible();
});

test("si el agente no estaba al abrir la página, aparece cuando vuelve", async ({ page, panel, logIn }) => {
  await panel.stopAgent();
  await logIn();
  await page.goto("/");
  await expect(page.getByText("El agente no responde")).toBeVisible();
  await panel.startAgent();
  await expect(page.getByRole("heading", { name: "Prendido" })).toBeVisible();
  await expect(page.getByText("Modo demo")).toBeVisible();
});

test("cuando vence la sesión, la pantalla vuelve al login", async ({ page, context, panel }) => {
  const value = createSession(DEMO_PASSWORD_HASH, Date.now() - SESSION_SECONDS * 1000 + 2000);
  await context.addCookies([{ name: SESSION_COOKIE, value, url: panel.url }]);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Prendido" })).toBeVisible();
  await expect(page).toHaveURL("/login", { timeout: 10_000 });
});
