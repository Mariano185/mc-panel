import type { Page } from "@playwright/test";
import { kickEveryone, stopServer, wait } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";

const form = (page: Page) => page.getByRole("form", { name: "Mandar un comando" });
const field = (page: Page) => form(page).getByRole("textbox", { name: "Comando" });
const sendButton = (page: Page) => form(page).getByRole("button", { name: "Mandar" });
const quick = (page: Page, name: string) => page.getByRole("group", { name: "Comandos comunes" }).getByRole("button", { name, exact: true });
const problem = (page: Page) => form(page).getByRole("alert");
const lines = (page: Page) => page.getByRole("region", { name: "Líneas del registro" }).getByRole("listitem");
const filter = (page: Page, name: string) => page.getByRole("group", { name: "Qué mostrar" }).getByRole("button", { name, exact: true });
const search = (page: Page) => page.getByRole("searchbox", { name: "Buscar en el registro" });

/** Escribe un comando y lo manda con Enter, sin esperar a ver qué pasa. */
async function trySend(page: Page, command: string) {
  await field(page).fill(command);
  await field(page).press("Enter");
}

/** Manda un comando que se acepta: el campo se vacía recién cuando el agente contestó que sí. */
async function send(page: Page, command: string) {
  await trySend(page, command);
  await expect(field(page)).toHaveValue("");
}

/** Los comandos que salieron del navegador, en orden. */
function sentCommands(page: Page): string[] {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/servers/1/action") sent.push(request.postDataJSON().params.command);
  });
  return sent;
}

/** Pega un texto en el campo, como con Ctrl+V. */
async function paste(page: Page, text: string) {
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await field(page).focus();
  await page.keyboard.press("ControlOrMeta+V");
}

test.beforeEach(async ({ page, context, logIn }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn();
  await page.goto("/servers/1/consola");
  // Hidratar, abrir los datos en vivo y dibujar unas 500 líneas puede pasar de los 5 s de un expect con la máquina cargada.
  await lines(page).first().waitFor();
  await expect(field(page)).toBeEnabled();
});

test("el comando y su respuesta aparecen en la consola, sin pedir confirmación", async ({ page }, testInfo) => {
  await send(page, "list");
  await expect(lines(page).last()).toContainText("There are 3 of a max of 20 players online: MateAmargo, Lunita22, ElZorro");
  await expect(lines(page).nth(-2)).toContainText("list");
  await expect(lines(page).nth(-2)).toHaveAttribute("data-kind", "command");
  await expect(field(page)).toBeFocused();

  // También uno que molesta a alguien, y con el botón en vez de Enter.
  await field(page).fill("kick ElZorro");
  await sendButton(page).click();
  await expect(lines(page).last()).toContainText("ElZorro left the game");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("consola.png") });
});

test("un botón rápido completa el campo y no lo manda", async ({ page }) => {
  const sent = sentCommands(page);
  await quick(page, "say").click();
  await expect(field(page)).toHaveValue("say ");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("hola a todos");
  await page.keyboard.press("Enter");
  // La línea llega en vivo antes que la respuesta del pedido: mientras tanto, otro Enter no se manda.
  await expect(field(page)).toHaveValue("");
  await expect(lines(page).last()).toContainText("[Server] hola a todos");

  // Pisa lo que hubiera escrito.
  await field(page).fill("algo a medias");
  await quick(page, "time set day").click();
  await expect(field(page)).toHaveValue("time set day");
  await send(page, "list");
  // Si un botón hubiera mandado algo, ese pedido habría salido antes que el siguiente.
  expect(sent).toEqual(["say hola a todos", "list"]);
});

test("las flechas recorren lo que se mandó, y el historial vive solo mientras la pestaña está abierta", async ({ page, context }) => {
  const sent = sentCommands(page);
  await send(page, "list");
  await send(page, "tps");
  // Mandar dos veces seguidas lo mismo no lo repite en el historial: después de tps viene list.
  await send(page, "tps");
  expect(sent).toEqual(["list", "tps", "tps"]);

  await field(page).fill("say a medio escribir");
  for (const [key, value] of [
    ["ArrowUp", "tps"],
    ["ArrowUp", "list"],
    ["ArrowUp", "list"],
    ["ArrowDown", "tps"],
    ["ArrowDown", "say a medio escribir"],
    ["ArrowDown", "say a medio escribir"],
  ]) {
    await field(page).press(key!);
    await expect(field(page)).toHaveValue(value!);
  }

  // Al recargar o ir a otra pantalla, en la misma pestaña, sigue.
  await page.getByRole("link", { name: "Inicio" }).click();
  await page.getByRole("link", { name: "Consola" }).click();
  await expect(field(page)).toBeEnabled();
  await field(page).press("ArrowUp");
  await expect(field(page)).toHaveValue("tps");

  // Otra pestaña empieza sin historial.
  const other = await context.newPage();
  await other.goto("/servers/1/consola");
  await expect(field(other)).toBeEnabled();
  await field(other).press("ArrowUp");
  await expect(field(other)).toHaveValue("");
});

test("un texto pegado con varias líneas se rechaza con una explicación", async ({ page, server }, testInfo) => {
  await field(page).fill("say ");
  await paste(page, "hola\nstop");
  await expect(problem(page)).toHaveText("Lo que pegaste tiene varias líneas, y un comando va en una sola. Pegá de a uno.");
  await expect(field(page)).toHaveValue("say ");
  await form(page).screenshot({ path: testInfo.outputPath("varias-lineas.png") });
  // Se borra al seguir escribiendo.
  await page.keyboard.type("hola");
  await expect(problem(page)).toBeEmpty();

  // Una sola línea copiada con su salto al final, sí.
  await field(page).fill("");
  await paste(page, "list\n");
  await expect(field(page)).toHaveValue("list");
  await expect(problem(page)).toBeEmpty();
  expect((await server.status()).shutdown).toBeNull();
});

test("lo que no se puede mandar dice por qué y queda en el campo para corregirlo", async ({ page, server }) => {
  const sent = (await server.consoleHistory()).length;
  const long = `say ${"x".repeat(300)}`;
  await trySend(page, long);
  await expect(problem(page)).toHaveText("El comando es demasiado largo: puede tener hasta 256 caracteres y tiene 304.");
  await expect(field(page)).toHaveValue(long);
  await trySend(page, "say a\tb");
  await expect(problem(page)).toHaveText("El comando tiene caracteres de control, como un tabulador, que la consola no acepta.");
  await trySend(page, "execute run stop");
  await expect(problem(page)).toHaveText("Para apagar o reiniciar, escribí stop o restart solos: así se avisa a los que juegan.");
  await trySend(page, "   ");
  await expect(problem(page)).toHaveText("Escribí un comando.");
  expect((await server.consoleHistory()).length).toBe(sent);
});

test("si el agente lo rechaza, se ve el motivo", async ({ page, server }) => {
  await page.route("**/api/servers/1/action", async (route) => {
    // Justo antes de que llegue, el server se cae.
    server.crash();
    await route.continue();
  });
  await trySend(page, "list");
  await expect(problem(page)).toHaveText("El server todavía está prendiendo.");
  await expect(field(page)).toHaveValue("list");
});

test("stop escrito apaga como el botón, avisando, y el server no se vuelve a prender solo", async ({ page, server }) => {
  await send(page, "/STOP");
  await expect(lines(page).last()).toContainText("[Server] El server se apaga en 10 segundos.");
  // Lo escrito aparece antes del aviso, como cualquier comando.
  await expect(lines(page).nth(-2)).toHaveAttribute("data-kind", "command");
  await expect(lines(page).nth(-2)).toContainText("/STOP");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect((await server.status()).shutdown?.restart).toBe(false);
  wait(server, 10);
  await expect(lines(page).last()).toContainText("Saving worlds");
  wait(server, 3);
  await expect(field(page)).toBeDisabled();
  await expect(field(page)).toHaveAccessibleDescription("El server está apagado. Prendelo desde el Inicio para mandar comandos.");
  wait(server, 120);
  expect((await server.status()).state).toBe("stopped");
});

test("restart escrito reinicia como el botón", async ({ page, server }) => {
  await kickEveryone(server);
  await send(page, " Restart ");
  await expect(field(page)).toHaveAccessibleDescription("El server está guardando el mundo: ahora no recibe comandos.");
  wait(server, 3);
  await expect(field(page)).toHaveAccessibleDescription("El server todavía está prendiendo. Cuando termine, vas a poder mandar comandos.");
  wait(server, 6);
  await expect(field(page)).toBeEnabled();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("con el server apagado el campo está deshabilitado, dice por qué y no pierde lo escrito", async ({ page, server }, testInfo) => {
  await field(page).fill("say ya vuelvo");
  await field(page).focus();
  await stopServer(server);
  wait(server, 3);
  await expect(field(page)).toBeDisabled();
  await expect(sendButton(page)).toBeDisabled();
  await expect(quick(page, "list")).toBeDisabled();
  await expect(form(page)).toContainText("El server está apagado. Prendelo desde el Inicio para mandar comandos.");
  // El foco no se va al principio de la página.
  await expect(form(page)).toBeFocused();
  await form(page).screenshot({ path: testInfo.outputPath("apagado.png") });

  await server.start();
  wait(server, 6);
  await expect(field(page)).toBeEnabled();
  await expect(field(page)).toHaveValue("say ya vuelvo");
  await expect(form(page)).not.toContainText("apagado");
});

test("al mandar un comando se vuelve a Todo y a lo último, para ver la respuesta", async ({ page }) => {
  await filter(page, "Chat").click();
  await search(page).fill("zafiro");
  await send(page, "say el zafiro es mío");
  await expect(filter(page, "Todo")).toHaveAttribute("aria-pressed", "true");
  await expect(search(page)).toHaveValue("");
  await expect(lines(page).last()).toContainText("[Server] el zafiro es mío");
  await expect(lines(page).last()).toBeInViewport();
});
