import type { Page } from "@playwright/test";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { kickEveryone, wait } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";

const row = (page: Page, name: string) =>
  page.getByRole("table", { name: "Jugadores" }).getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
const detail = (page: Page) => page.getByRole("complementary", { name: "Detalle del jugador" });
const actions = (page: Page) => detail(page).getByRole("group", { name: "Echar o banear" });
const button = (page: Page, name: string) => actions(page).getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("alertdialog");
const reason = (page: Page) => dialog(page).getByRole("textbox", { name: "Motivo (opcional)" });
const withIp = (page: Page) => dialog(page).getByRole("checkbox", { name: "Banear también la IP" });
const walker = (page: Page, name: string) => page.getByRole("button", { name: `Hacer saltar a ${name}` });
/** El texto de cada línea de la consola, sin la hora ni la marca. */
const consoleTexts = (page: Page) =>
  page.getByRole("region", { name: "Líneas del registro" }).getByRole("listitem").evaluateAll((items) => items.map((item) => item.lastElementChild!.textContent!));
/** Las IPs inventadas de la demo. No pueden llegar al navegador por ningún lado. */
const DEMO_ADDRESS = /203\.0\.113\.\d+/;

test.beforeEach(async ({ logIn }) => logIn());

test("banear con la IP y sacar el ban: se ve en la lista, en el paisaje y en la consola, y la IP nunca", async ({ page, context, server }, testInfo) => {
  const home = await context.newPage();
  await home.goto("/");
  await expect(walker(home, "ElZorro")).toBeVisible();

  await page.goto("/jugadores?jugador=ElZorro");
  await expect(actions(page).getByRole("button")).toHaveText(["Echar", "Banear"]);
  await button(page, "Banear").click();
  await expect(dialog(page).getByRole("heading")).toHaveText("¿Banear a ElZorro?");
  await expect(dialog(page)).toContainText("Sale del server y no puede volver a entrar hasta que le saques el ban.");
  // Viene marcada.
  await expect(withIp(page)).toBeChecked();
  await reason(page).fill("Rompió la granja");
  await page.screenshot({ path: testInfo.outputPath("banear.png") });
  await dialog(page).getByRole("button", { name: "Banear" }).click();
  await expect(dialog(page)).toHaveCount(0);

  // En la lista, en el detalle y en su pedazo de paisaje, tras la reja.
  await expect(row(page, "ElZorro").getByRole("cell").first()).toHaveText(/^Baneado hace \d+ s$/);
  await expect(detail(page)).toContainText(/Baneado hace \d+ s\. El ban también es por IP\./);
  await expect(detail(page).locator(".bars")).toHaveCount(1);
  await expect(actions(page).getByRole("button")).toHaveText(["Sacar el ban"]);
  await expect(actions(page)).toContainText("También libera su IP.");
  // La reja cae en medio segundo.
  await detail(page).locator(".bars").evaluate((bars) => Promise.all(bars.getAnimations().map((animation) => animation.finished)));
  await page.screenshot({ path: testInfo.outputPath("baneado.png") });
  // En el paisaje del Inicio deja de caminar.
  await expect(walker(home, "ElZorro")).toBeHidden();
  await expect(walker(home, "Lunita22")).toBeVisible();

  await page.goto("/consola");
  await expect.poll(() => consoleTexts(page)).toEqual(expect.arrayContaining([
    "ban ElZorro Rompió la granja",
    "Banned ElZorro: Rompió la granja",
    "ElZorro left the game",
    "ban-ip (IP oculta) ElZorro: Rompió la granja",
    "Banned IP (IP oculta): ElZorro: Rompió la granja",
  ]));
  expect(await page.content()).not.toMatch(DEMO_ADDRESS);

  // Sacar el ban no pregunta, y libera también la IP.
  await page.goto("/jugadores?jugador=ElZorro");
  await button(page, "Sacar el ban").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(row(page, "ElZorro").getByRole("cell").first()).toHaveText(/^Desconectado hace \d+ s$/);
  await expect(detail(page).getByText(/^Desconectado hace \d+ s$/)).toBeVisible();
  await expect(detail(page).locator(".bars")).toHaveCount(0);
  await expect(actions(page).getByRole("button")).toHaveText(["Banear"]);
  expect(await page.content()).not.toMatch(DEMO_ADDRESS);
  server.join("ElZorro");
  await expect(walker(home, "ElZorro")).toBeVisible();

  await page.goto("/consola");
  await expect.poll(() => consoleTexts(page)).toEqual(expect.arrayContaining(["pardon ElZorro", "Unbanned ElZorro", "pardon-ip (IP oculta)", "Unbanned IP (IP oculta)"]));
});

test("si no se conoce la IP se banea solo el nombre, y la pantalla lo aclara", async ({ page }) => {
  // Jugó antes de que arrancara el server: no está en el registro.
  await page.goto("/jugadores?jugador=PampaDev");
  await button(page, "Banear").click();
  await expect(dialog(page)).toContainText("No puede volver a entrar hasta que le saques el ban.");
  await expect(dialog(page)).toContainText("No se conoce su IP: se banea solo el nombre.");
  await expect(withIp(page)).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Banear" }).click();
  await expect(detail(page)).toContainText(/Baneado hace \d+ s\. El ban es solo por el nombre: no se conoce su IP\./);
  await expect(actions(page)).not.toContainText("IP");

  // Y si se conoce, se puede desmarcar.
  await page.goto("/jugadores?jugador=Cactus_7");
  await button(page, "Banear").click();
  await withIp(page).uncheck();
  await dialog(page).getByRole("button", { name: "Banear" }).click();
  await expect(detail(page).getByText(/^Baneado hace \d+ s\. El ban es solo por el nombre\.$/)).toBeVisible();

  await page.goto("/consola");
  await expect.poll(() => consoleTexts(page)).toEqual(expect.arrayContaining(["ban PampaDev", "Banned PampaDev: Banned by an operator", "ban Cactus_7"]));
  expect((await consoleTexts(page)).filter((text) => text.startsWith("ban-ip"))).toEqual([]);
});

test("si su IP ya está baneada por otro ban, se banea solo el nombre, y al sacarle el ban la pantalla dice que sigue sin poder entrar", async ({ page, server }) => {
  // Un ban de su IP escrito a mano, sin su nombre en el motivo.
  await server.sendCommand("ban-ip ElZorro");
  await page.goto("/jugadores?jugador=ElZorro");
  await expect(detail(page).getByText(/^Desconectado hace \d+ s\. Su IP está baneada por otro ban: no puede entrar\.$/)).toBeVisible();
  await expect(actions(page).getByRole("button")).toHaveText(["Banear"]);

  await button(page, "Banear").click();
  await expect(dialog(page)).toContainText("Su IP ya está baneada por otro ban: se banea solo el nombre.");
  await expect(withIp(page)).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Banear" }).click();
  await expect(detail(page).getByText(/^Baneado hace \d+ s\. Su IP también está baneada, por otro ban\.$/)).toBeVisible();
  await expect(actions(page)).toContainText("Su IP queda baneada por otro ban.");

  await button(page, "Sacar el ban").click();
  await expect(detail(page).getByText(/^Desconectado hace \d+ s\. Su IP está baneada por otro ban: no puede entrar\.$/)).toBeVisible();
  await expect(actions(page).getByRole("button")).toHaveText(["Banear"]);
  expect(await page.content()).not.toMatch(DEMO_ADDRESS);
});

test("echar pregunta antes, acepta un motivo y Enter confirma; se va del paisaje y la consola lo muestra", async ({ page, context }, testInfo) => {
  const home = await context.newPage();
  await home.goto("/");
  await expect(walker(home, "Lunita22")).toBeVisible();

  await page.goto("/jugadores?jugador=Lunita22");
  await button(page, "Echar").click();
  await expect(dialog(page).getByRole("heading")).toHaveText("¿Echar a Lunita22?");
  await expect(dialog(page)).toContainText("Sale del server, pero puede volver a entrar cuando quiera.");
  await expect(reason(page)).toHaveAccessibleDescription("Lo ve en su pantalla al salir. Hasta 100 caracteres.");
  await reason(page).fill("Andá a dormir");
  await page.screenshot({ path: testInfo.outputPath("echar.png") });
  await reason(page).press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect(row(page, "Lunita22").getByRole("cell").first()).toHaveText(/^Desconectado hace \d+ s$/);
  await expect(actions(page).getByRole("button")).toHaveText(["Banear"]);
  await expect(walker(home, "Lunita22")).toBeHidden();

  await page.goto("/consola");
  await expect.poll(() => consoleTexts(page)).toEqual(expect.arrayContaining(["kick Lunita22 Andá a dormir", "Kicked Lunita22: Andá a dormir", "Lunita22 left the game"]));
});

test("el motivo tiene un largo máximo: si se pasa lo dice y no deja confirmar", async ({ page, server }) => {
  await page.goto("/jugadores?jugador=ElZorro");
  await button(page, "Echar").click();
  await reason(page).fill("x".repeat(101));
  await expect(reason(page)).toHaveAttribute("aria-invalid", "true");
  await expect(reason(page)).toHaveAccessibleDescription("El motivo es demasiado largo: puede tener hasta 100 caracteres y tiene 101.");
  await dialog(page).getByRole("button", { name: "Echar" }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(reason(page)).toBeFocused();
  expect((await server.players()).find(({ name }) => name === "ElZorro")?.status).toBe("online");

  await reason(page).press("Backspace");
  await expect(reason(page)).toHaveAttribute("aria-invalid", "false");
  await dialog(page).getByRole("button", { name: "Echar" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(detail(page)).toContainText(/Desconectado hace \d+ s/);
});

test("al cancelar no pasa nada, el foco vuelve al botón y al abrir de nuevo el diálogo empieza de cero", async ({ page, server }) => {
  await page.goto("/jugadores?jugador=ElZorro");
  await button(page, "Banear").click();
  await withIp(page).uncheck();
  await reason(page).fill("por las dudas");
  await dialog(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, "Banear")).toBeFocused();
  expect((await server.players()).find(({ name }) => name === "ElZorro")?.status).toBe("online");

  await page.keyboard.press("Enter");
  await expect(reason(page)).toHaveValue("");
  await expect(withIp(page)).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
});

test("si mientras tanto alguien ya lo baneó, explica qué pasó", async ({ page, server }) => {
  await page.goto("/jugadores?jugador=ElZorro");
  await button(page, "Banear").click();
  // Lo banean desde la consola justo antes de que llegue el pedido, y la pantalla se entera antes de la respuesta.
  await page.route("/api/action", async (route) => {
    await server.ban("ElZorro", { withIp: false });
    await expect(detail(page)).toContainText("Baneado");
    await route.continue();
  });
  await dialog(page).getByRole("button", { name: "Banear" }).click();
  await expect(actions(page).getByRole("alert")).toHaveText(
    "ElZorro ya estaba baneado, solo por el nombre. No se cambió nada: para banear también su IP, sacale el ban y volvé a banearlo.",
  );
  await expect(actions(page).getByRole("button")).toHaveText(["Sacar el ban"]);
});

test("con el server apagado no se puede banear ni sacar un ban, y dice por qué", async ({ page, server }) => {
  // Anota cada pedido de una acción en el momento en que sale, sin esperar respuesta.
  await page.addInitScript(() => {
    const original = window.fetch;
    const sent: unknown[] = [];
    Object.assign(window, { sentActions: sent });
    window.fetch = (input, init) => {
      if (String(input).includes("/api/action")) sent.push(init?.body);
      return original(input, init);
    };
  });
  const sentActions = () => page.evaluate(() => (window as unknown as { sentActions: unknown[] }).sentActions);
  await kickEveryone(server);
  await server.stop();
  wait(server, 3);
  await page.goto("/jugadores?jugador=RompeTodo99");
  await expect(actions(page)).toContainText("El server está apagado. Prendelo desde el Inicio para banear o sacar un ban.");
  await expect(button(page, "Sacar el ban")).toHaveAttribute("aria-disabled", "true");
  // Queda enfocable, pero no hace nada: el pedido saldría en el mismo clic.
  await button(page, "Sacar el ban").click({ force: true });
  expect(await sentActions()).toEqual([]);
  await page.goto("/jugadores?jugador=Cactus_7");
  await expect(button(page, "Banear")).toHaveAttribute("aria-disabled", "true");
  await button(page, "Banear").click({ force: true });
  await expect(dialog(page)).toHaveCount(0);
  expect(await sentActions()).toEqual([]);
  const players = await server.players();
  expect(players.map(({ name, status }) => [name, status])).toEqual(expect.arrayContaining([["RompeTodo99", "banned"], ["Cactus_7", "offline"]]));
});

test("en solo lectura no hay botones para echar ni banear", async ({ page, panel }) => {
  await panel.stopAgent();
  await panel.startAgent(new SimulatedServer({ seed: 1, readOnly: true }));
  await page.goto("/jugadores?jugador=ElZorro");
  await expect(detail(page)).toContainText("Conectado hace");
  await expect(page.getByText("Solo lectura: desde acá podés mirar el server, pero no cambiar nada.")).toBeVisible();
  await expect(actions(page)).toHaveCount(0);
  await expect(detail(page).getByRole("button")).toHaveCount(0);
});
