import { SimulatedServer } from "../agent/simulated-server.ts";
import { SESSION_SECONDS } from "../src/lib/session.ts";
import { stopServer, wait } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";

test("los cambios del server se ven sin recargar", async ({ page, server, logIn }) => {
  await logIn();
  await page.goto("/servers/1");
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Prendido");
  await stopServer(server);
  await expect(title).toHaveText("Guardando el mundo…", { timeout: 1000 });
  wait(server, 10);
  await expect(title).toHaveText("Apagado");
});

test("una caída y los problemas se leen con su motivo", async ({ page, server, logIn }) => {
  await logIn();
  await page.goto("/servers/1");
  await expect(page.getByText("Se cayó")).toBeHidden();
  server.crash();
  await expect(page.getByText("Se cayó y está volviendo a prender.")).toBeVisible();
  wait(server, 10);
  await expect(page.getByText("Se cayó y volvió a prender.")).toBeVisible();

  server.hangNextStop();
  await stopServer(server);
  wait(server, 10);
  await expect(page.getByRole("heading", { name: "Con problemas" })).toBeVisible();
  await expect(page.getByText("El apagado no termina.")).toBeVisible();
  await stopServer(server);
  wait(server, 10);
  server.failNextStart();
  await server.start();
  wait(server, 10);
  await expect(page.getByText("El server no logra arrancar.")).toBeVisible();
});

test("si se corta el agente avisa, y se recupera solo", async ({ page, panel, logIn }) => {
  await logIn();
  await page.goto("/servers/1");
  const notice = page.getByText("El agente no responde");
  await expect(page.getByText("Modo demo")).toBeVisible();
  await expect(notice).toBeHidden();
  await panel.stopAgent();
  await expect(notice).toBeVisible();
  const restarted = new SimulatedServer({ seed: 2 });
  await stopServer(restarted);
  await panel.startAgent(restarted);
  await expect(notice).toBeHidden();
  await expect(page.getByRole("heading", { name: "Guardando el mundo…" })).toBeVisible();
});

test("si el agente no estaba al abrir la página, aparece cuando vuelve", async ({ page, panel, logIn }) => {
  await panel.stopAgent();
  await logIn();
  await page.goto("/servers/1");
  await expect(page.getByText("El agente no responde")).toBeVisible();
  await panel.startAgent();
  await expect(page.getByRole("heading", { name: "Prendido" })).toBeVisible();
  await expect(page.getByText("Modo demo")).toBeVisible();
});

test("cuando vence la sesión, la pantalla vuelve al login", async ({ page, logIn }) => {
  await logIn(Date.now() - SESSION_SECONDS * 1000 + 2000);
  await page.goto("/servers/1");
  await expect(page.getByRole("heading", { name: "Prendido" })).toBeVisible();
  await expect(page).toHaveURL("/login", { timeout: 10_000 });
});

test("con demasiadas pestañas abiertas, la que sobra lo dice y se arregla sola al cerrar otra", async ({ page, panel, logIn }) => {
  await logIn();
  const others = Array.from({ length: 20 }, () => new AbortController());
  // Hay que tenerlas a mano: Node corta las que ya no usa nadie, y dejarían de sobrar.
  const open = await Promise.all(others.map(({ signal }) => fetch(`${panel.url}/api/servers/1/events`, { headers: { cookie: panel.cookie() }, signal })));
  await page.goto("/servers/1");
  const notice = page.getByText("Tenés el panel abierto en demasiadas pestañas. Cerrá alguna para que esta se actualice.");
  await expect(notice).toBeVisible();
  // Sigue probando sin decir otra cosa en el medio.
  await page.waitForTimeout(2500);
  await expect(notice).toBeVisible();
  expect(open.map(({ status }) => status)).toEqual(others.map(() => 200));
  for (const other of others) other.abort();
  await expect(notice).toBeHidden();
});
