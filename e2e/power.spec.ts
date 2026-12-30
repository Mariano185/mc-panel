import assert from "node:assert/strict";
import type { Page } from "@playwright/test";
import { ManagedServer } from "../agent/managed-server.ts";
import { parseService } from "../agent/systemd.ts";
import { systemctlShow } from "../test/systemctl.ts";
import { kickEveryone, wait } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";

const title = (page: Page) => page.getByRole("heading", { level: 1 });
const controls = (page: Page) => page.getByRole("group", { name: "Prender y apagar" });
const button = (page: Page, name: string) => controls(page).getByRole("button", { name });
const dialog = (page: Page) => page.getByRole("alertdialog");
const landscape = (page: Page) => page.getByRole("region", { name: "Estado del server" });

test.beforeEach(async ({ page, logIn }) => {
  await logIn();
  await page.goto("/servers/1");
  // Hasta que la pantalla responde, los botones no hacen nada: después, el teclado ya sirve.
  await expect(button(page, "Apagar")).toBeEnabled();
});

test("el ciclo completo: apagar, prender y reiniciar", async ({ page, server }, testInfo) => {
  let step = 0;
  const shows = async (text: string, buttons: string[]) => {
    await expect(title(page)).toHaveText(text);
    await expect(controls(page).getByRole("button")).toHaveText(buttons);
    await landscape(page).screenshot({ path: testInfo.outputPath(`${++step}.png`) });
  };
  await shows("Prendido", ["Reiniciar", "Apagar"]);
  await button(page, "Apagar").click();
  await expect(dialog(page)).toContainText("Hay 3 jugadores conectados. Se les avisa en el chat y a los 10 segundos se apaga.");
  await page.screenshot({ path: testInfo.outputPath("dialogo.png") });
  await dialog(page).getByRole("button", { name: "Apagar" }).click();
  await expect(landscape(page)).toContainText(/Se apaga en \d+ s/);
  await shows("Prendido", []);
  wait(server, 10);
  await shows("Guardando el mundo…", []);
  wait(server, 3);
  await shows("Apagado", ["Prender"]);

  await button(page, "Prender").click();
  await shows("Prendiendo…", []);
  await expect(dialog(page)).toHaveCount(0);
  wait(server, 6);
  await shows("Prendido", ["Reiniciar", "Apagar"]);

  await kickEveryone(server);
  await button(page, "Reiniciar").click();
  await expect(dialog(page)).toContainText("No hay nadie jugando: se reinicia en el momento.");
  await dialog(page).getByRole("button", { name: "Reiniciar" }).click();
  await shows("Guardando el mundo…", []);
  wait(server, 3);
  await shows("Prendiendo…", []);
  wait(server, 6);
  await shows("Prendido", ["Reiniciar", "Apagar"]);
});

test("durante la espera se ve cuánto falta, segundo a segundo", async ({ page, server }) => {
  await button(page, "Reiniciar").click();
  await dialog(page).getByRole("button", { name: "Reiniciar" }).click();
  await expect(landscape(page)).toContainText(/Se reinicia en (10|9) s/);
  await expect(landscape(page)).toContainText("Se reinicia en 8 s", { timeout: 4000 });
  await expect(landscape(page)).toContainText("Se reinicia en 7 s", { timeout: 2000 });
  // Al recargar, o en otra pestaña, la cuenta sigue: es del agente.
  await page.reload();
  await expect(landscape(page)).toContainText("Se reinicia en");
  expect((await server.status()).shutdown?.restart).toBe(true);
});

test("el diálogo atrapa el foco, se cierra con Escape y lo devuelve al botón", async ({ page, server }) => {
  const stopButton = button(page, "Apagar");
  await stopButton.focus();
  for (const close of ["Escape", "Cancelar"]) {
    await page.keyboard.press("Enter");
    await expect(dialog(page).getByRole("button", { name: "Cancelar" })).toBeFocused();
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press(i < 3 ? "Tab" : "Shift+Tab");
      await expect(dialog(page).locator(":focus")).toHaveCount(1);
    }
    if (close === "Escape") await page.keyboard.press("Escape");
    else await dialog(page).getByRole("button", { name: close }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(stopButton).toBeFocused();
  }
  expect((await server.status()).shutdown).toBeNull();
});

test("con el diálogo abierto, la página de atrás no se desplaza", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 400 });
  await button(page, "Apagar").click();
  await expect(dialog(page)).toBeVisible();
  const before = await page.evaluate(() => scrollY);
  await page.mouse.move(10, 200);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => scrollY)).toBe(before);

  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before);
});

test("cuando el botón desaparece, el foco queda en el mismo lugar", async ({ page, server }) => {
  await button(page, "Apagar").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(landscape(page)).toContainText("Se apaga en");
  await expect(controls(page)).toBeFocused();
  wait(server, 13);
  await expect(button(page, "Prender")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(button(page, "Prender")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText("Prendiendo…");
  await expect(controls(page)).toBeFocused();

  // También si el server cambia con la confirmación abierta.
  wait(server, 6);
  await button(page, "Reiniciar").click();
  await expect(dialog(page)).toBeVisible();
  server.crash();
  await expect(dialog(page)).toHaveCount(0);
  await expect(controls(page)).toBeFocused();
});

test("la cantidad de jugadores se actualiza con la confirmación abierta", async ({ page, server }) => {
  await button(page, "Apagar").click();
  await expect(dialog(page)).toContainText("Hay 3 jugadores conectados");
  server.join("Cactus_7");
  await expect(dialog(page)).toContainText("Hay 4 jugadores conectados");
  for (const name of ["MateAmargo", "Lunita22", "ElZorro"]) await server.kick(name);
  await expect(dialog(page)).toContainText("Hay 1 jugador conectado. Se le avisa");
  await server.kick("Cactus_7");
  await expect(dialog(page)).toContainText("No hay nadie jugando");
});

/** Hace esperar las respuestas del panel hasta que la prueba las suelta, y anota qué acciones se pidieron. */
async function holdActions(page: Page) {
  const sent: string[] = [];
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/api/servers/1/action", async (route) => {
    sent.push(route.request().postDataJSON().action);
    await held;
    await route.continue();
  });
  return { sent, release };
}

test("dos clics seguidos mandan un solo pedido", async ({ page, server }) => {
  // Con el panel lento, el segundo clic llega antes que la respuesta.
  const { sent, release } = await holdActions(page);
  await button(page, "Apagar").click();
  await dialog(page).getByRole("button", { name: "Apagar" }).dblclick();
  await expect(dialog(page)).toHaveCount(0);
  // Mientras espera la respuesta tampoco se abre de nuevo la confirmación.
  await button(page, "Apagar").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  release();
  await expect(landscape(page)).toContainText("Se apaga en");
  expect(sent).toEqual(["server.stop"]);
  wait(server, 13);
  await button(page, "Prender").dblclick();
  await expect(title(page)).toHaveText("Prendiendo…");
  expect(sent).toEqual(["server.stop", "server.start"]);
});

test("al confirmar, el foco vuelve al botón mientras espera la respuesta", async ({ page }) => {
  const { sent, release } = await holdActions(page);
  await button(page, "Apagar").click();
  await dialog(page).getByRole("button", { name: "Apagar" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, "Apagar")).toBeFocused();
  await expect(button(page, "Apagar")).toHaveAttribute("aria-disabled", "true");
  release();
  await expect(landscape(page)).toContainText("Se apaga en");
  expect(sent).toEqual(["server.stop"]);
});

test("si el agente rechaza la acción, se ve el motivo", async ({ page, server, panel }) => {
  await page.route("**/api/servers/1/action", async (route) => {
    // Justo antes, otra pestaña pidió lo mismo.
    await server.stop().catch(() => {});
    await expect(landscape(page)).toContainText("Se apaga en");
    await route.continue();
  });
  await button(page, "Reiniciar").click();
  await dialog(page).getByRole("button", { name: "Reiniciar" }).click();
  await expect(controls(page).getByRole("alert")).toHaveText("El server ya está por apagarse.");
  expect((await server.status()).shutdown?.restart).toBe(false);

  wait(server, 13);
  // Cuando el server cambia, el motivo ya no vale.
  await expect(controls(page).getByRole("alert")).toBeEmpty();
  await expect(button(page, "Prender")).toBeVisible();
  await page.unroute("**/api/servers/1/action");
  await panel.stopAgent();
  await button(page, "Prender").click();
  await expect(controls(page).getByRole("alert")).toHaveText("El agente no responde. Fijate que esté corriendo.");
});

test("con problemas ofrece volver a probar", async ({ page, server }) => {
  server.crash();
  server.failNextStart();
  wait(server, 6);
  await expect(controls(page).getByRole("button")).toHaveText(["Prender"]);
  await server.start();
  wait(server, 6);
  await kickEveryone(server);
  server.hangNextStop();
  await server.stop();
  wait(server, 3);
  await expect(title(page)).toHaveText("Con problemas");
  await expect(controls(page).getByRole("button")).toHaveText(["Apagar"]);
});

test("si no se pudo avisar en el chat, la pantalla lo dice y se apaga igual", async ({ page, panel }) => {
  let stopped = false;
  const service = async () => parseService(systemctlShow(stopped ? "apagado" : "prendido"));
  const container = {
    look: service,
    start: async () => {},
    restart: async () => {},
    giveUp: async () => {},
    stop: async () => void (stopped = true),
    type: async () => Promise.reject(new Error("Docker no contesta.")),
  };
  const askGame = async () => (stopped ? null : { version: "Paper 26.4", playersOnline: 1, maxPlayers: 20, names: ["ElZorro"] });
  const server = new ManagedServer({ service, askGame }, container, { options: async () => assert.fail("no hay nada que crear"), noticeMs: 3000 });
  await server.look();
  await panel.stopAgent();
  await panel.startAgent(server);
  await page.reload();
  await expect(button(page, "Apagar")).toBeEnabled();
  await button(page, "Apagar").click();
  await dialog(page).getByRole("button", { name: "Apagar" }).click();
  await expect(landscape(page)).toContainText(/Se apaga en \d+ s\. No se pudo avisar en el chat\./);
  await expect(title(page)).not.toHaveText("Prendido", { timeout: 6000 });
  server.close();
});
