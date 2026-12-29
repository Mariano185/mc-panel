import type { Browser } from "@playwright/test";
import { DEMO_NEWCOMER } from "../src/lib/demo.ts";
import { expect, test } from "./fixtures.ts";

/** Otra persona, en su propio navegador, que ya entró. */
async function friendPage(browser: Browser, panel: { url: string; cookie: (now?: number, name?: string) => string }) {
  const context = await browser.newContext({ baseURL: panel.url });
  const [name, value] = panel.cookie(undefined, DEMO_NEWCOMER).split("=") as [string, string];
  await context.addCookies([{ name, value, url: panel.url }]);
  return context.newPage();
}

test("sumar a alguien, cambiarle lo que ve y sacarlo, con su panel abierto", async ({ page, browser, panel, logIn }) => {
  await logIn();
  const friend = await friendPage(browser, panel);
  const menu = friend.getByRole("navigation").getByRole("link");
  await friend.goto("/");
  await expect(friend.getByText("Todavía no estás en ningún server.")).toBeVisible();

  await page.goto("/servers/1");
  await page.getByRole("link", { name: "Miembros" }).click();
  await page.getByRole("link", { name: "Sumar a TintaRoja" }).click();
  await page.getByRole("button", { name: "Sumar al server" }).click();
  const row = page.getByRole("listitem").filter({ hasText: "TintaRoja" });
  await expect(row).toContainText("Ve Jugadores, Gráficos");

  await friend.reload();
  await friend.getByRole("link", { name: "El server de MateAmargo" }).click();
  await expect(menu).toHaveText(["Mis servers", "Inicio", "Tramposos", "Bitácora", "Jugadores", "Gráficos", "Mi cuenta"]);
  await expect(friend.getByText("Solo lectura")).toBeVisible();
  await friend.getByRole("link", { name: "Ver a ElZorro" }).click();
  await expect(friend.getByRole("heading", { name: "Jugadores", exact: true })).toBeVisible();

  // Está mirando Jugadores justo cuando se lo sacan.
  await page.getByRole("link", { name: "Cambiar los permisos de TintaRoja" }).click();
  await page.getByRole("checkbox", { name: "Jugadores", exact: true }).uncheck();
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(row).toContainText("Ve Gráficos");
  await expect(friend.getByText("Acá no hay nada")).toBeVisible();
  await friend.goto("/servers/1");
  await expect(menu).toHaveText(["Mis servers", "Inicio", "Tramposos", "Bitácora", "Gráficos", "Mi cuenta"]);
  await expect(friend.getByText("ElZorro").first()).toBeVisible();
  await expect(friend.getByRole("link", { name: "Ver a ElZorro" })).toHaveCount(0);

  await page.getByRole("link", { name: "Sacar a TintaRoja" }).click();
  await page.getByRole("button", { name: "Sacar" }).click();
  await expect(friend.getByText("Acá no hay nada")).toBeVisible();
  await friend.getByRole("link", { name: "Volver al panel" }).click();
  await expect(friend.getByText("Todavía no estás en ningún server.")).toBeVisible();
});

test("si le cambian lo que ve mientras se le abre la página, se arma de nuevo", async ({ browser, panel, page, logIn }) => {
  await logIn();
  await page.goto("/servers/1/miembros");
  await page.getByRole("link", { name: "Sumar a TintaRoja" }).click();
  await page.getByRole("button", { name: "Sumar al server" }).click();

  const friend = await friendPage(browser, panel);
  let connect = () => {};
  const waiting = new Promise<void>((resolve) => (connect = resolve));
  await friend.route("**/events", async (route) => {
    await waiting;
    await route.continue();
  });
  await friend.goto("/servers/1/jugadores");
  await page.getByRole("link", { name: "Cambiar los permisos de TintaRoja" }).click();
  await page.getByRole("checkbox", { name: "Jugadores", exact: true }).uncheck();
  await page.getByRole("button", { name: "Guardar" }).click();
  connect();
  await expect(friend.getByText("Acá no hay nada")).toBeVisible();
});

test("marcar un permiso, usarlo y perderlo con el panel abierto", async ({ page, browser, panel, logIn, server }) => {
  await logIn();
  await page.goto("/servers/1/miembros");
  await page.getByRole("link", { name: "Sumar a TintaRoja" }).click();
  await page.getByRole("checkbox", { name: "Prender y apagar" }).check();
  await page.getByRole("button", { name: "Sumar al server" }).click();
  const row = page.getByRole("listitem").filter({ hasText: "TintaRoja" });
  await expect(row).toContainText("Ve Jugadores, Gráficos. Puede prender y apagar.");

  const friend = await friendPage(browser, panel);
  await friend.goto("/servers/1");
  await friend.getByRole("button", { name: "Reiniciar" }).click();
  await friend.getByRole("alertdialog").getByRole("button", { name: "Reiniciar" }).click();
  await expect(friend.getByRole("timer")).toBeVisible();
  for (let i = 0; i < 25; i++) server.tick();
  await expect(friend.getByRole("button", { name: "Apagar" })).toBeVisible();

  await page.getByRole("link", { name: "Cambiar los permisos de TintaRoja" }).click();
  await page.getByRole("checkbox", { name: "Prender y apagar" }).uncheck();
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(friend.getByText("Solo lectura")).toBeVisible();
  await expect(friend.getByRole("button", { name: "Apagar" })).toHaveCount(0);
});

test("en el celular y con el teclado: lo que se hace marca lo que necesita ver, y avisa qué es mandar comandos", async ({ page, logIn }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await logIn();
  await page.goto("/servers/1/miembros?sumar=3");
  const box = (name: string) => page.getByRole("checkbox", { name, exact: true });
  await expect(box("Mandar comandos")).toHaveAccessibleDescription("Todo lo que se puede hacer en el juego: equivale a ser operador. Incluye ver Consola.");
  await box("Consola").focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await expect(box("Mandar comandos")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(box("Consola")).toBeChecked();
  await box("Consola").focus();
  await page.keyboard.press("Space");
  await expect(box("Mandar comandos")).not.toBeChecked();
  await box("Manejar jugadores").focus();
  await page.keyboard.press("Space");
  await page.screenshot({ path: testInfo.outputPath("miembros.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listitem").filter({ hasText: "TintaRoja" })).toContainText("Ve Jugadores, Gráficos. Puede manejar jugadores.");
});
