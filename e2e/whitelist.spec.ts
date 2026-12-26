import type { Page } from "@playwright/test";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { kickEveryone, wait } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";
import { consoleTexts, recordActions } from "./helpers.ts";

const section = (page: Page) => page.getByRole("region", { name: "Lista blanca" });
/** Los nombres de la lista, en orden. Cada fila tiene además el botón para sacarlo. */
const names = (page: Page) =>
  section(page).getByRole("list", { name: "Nombres en la lista blanca" }).getByRole("listitem").locator(":scope > span:first-of-type");
const button = (page: Page, name: string) => section(page).getByRole("button", { name, exact: true });
const newName = (page: Page) => section(page).getByRole("textbox", { name: "Agregar un nombre" });
const dialog = (page: Page) => page.getByRole("alertdialog");

const EMPTY_WARNING = "La lista está vacía: si la prendés, no va a poder entrar nadie.";
const ALL_OUTSIDE = "MateAmargo, Lunita22 y ElZorro están jugando y no figuran en la lista: no se los echa, pero si salen no van a poder volver a entrar.";

/** Todo lo que dice la página afuera de la sección de la lista blanca. */
const textOutside = (page: Page) =>
  page.evaluate(() => {
    const copy = document.body.cloneNode(true) as HTMLElement;
    for (const hidden of copy.querySelectorAll("script, style, template")) hidden.remove();
    for (const heading of copy.querySelectorAll("h2")) if (heading.textContent === "Lista blanca") heading.closest("section")!.remove();
    return copy.textContent!;
  });

test.beforeEach(async ({ logIn }) => logIn());

test("prenderla vacía avisa que no va a poder entrar nadie, deja seguir y no echa a los que juegan", async ({ page, server }, testInfo) => {
  await page.goto("/servers/1/jugadores");
  await expect(section(page)).toContainText("Apagada: puede entrar cualquiera que no esté baneado.");
  await expect(section(page)).toContainText("Todavía no hay nadie en la lista.");
  await button(page, "Prender la lista blanca").click();
  await expect(dialog(page).getByRole("heading")).toHaveText("¿Prender la lista blanca?");
  await expect(dialog(page)).toContainText(EMPTY_WARNING);
  await expect(dialog(page)).toContainText(ALL_OUTSIDE);
  await page.screenshot({ path: testInfo.outputPath("prender-vacia.png") });
  await dialog(page).getByRole("button", { name: "Prender" }).click();
  await expect(dialog(page)).toHaveCount(0);

  await expect(section(page)).toContainText("Prendida: solo pueden entrar los que figuran en ella.");
  await expect(section(page)).toContainText("La lista está vacía: no puede entrar nadie.");
  await expect(section(page)).not.toContainText("Todavía no hay nadie en la lista.");
  await expect(section(page)).toContainText(ALL_OUTSIDE);
  await expect(button(page, "Apagar la lista blanca")).toBeVisible();
  expect(await server.whitelist()).toEqual({ enabled: true, names: [] });
  expect((await server.players()).filter(({ status }) => status === "online").map(({ name }) => name)).toEqual(["MateAmargo", "Lunita22", "ElZorro"]);
  await page.screenshot({ path: testInfo.outputPath("prendida.png") });

  await page.goto("/servers/1/consola");
  await expect.poll(() => consoleTexts(page)).toEqual(expect.arrayContaining(["whitelist on", "Whitelist is now turned on"]));
});

test("no se puede prender vacía sin haber visto el aviso", async ({ page, server }) => {
  await server.addToWhitelist("MateAmargo");
  await page.goto("/servers/1/jugadores");
  await button(page, "Prender la lista blanca").click();
  await expect(dialog(page)).toContainText("Tiene 1 nombre: solo ese jugador va a poder entrar.");
  await expect(dialog(page)).not.toContainText(EMPTY_WARNING);

  // Si la vacían justo cuando se confirma, el pedido sale sin haber visto el aviso: el agente no la prende.
  // La pantalla se entera antes de la respuesta: si no, el aviso en vivo llegaría después y borraría el rechazo.
  await page.route("/api/servers/1/action", async (route) => {
    await server.removeFromWhitelist("MateAmargo");
    await expect(section(page)).toContainText("Todavía no hay nadie en la lista.");
    await route.continue();
  });
  await dialog(page).getByRole("button", { name: "Prender" }).click();
  await expect(section(page).getByRole("alert")).toHaveText("La lista blanca está vacía: si la prendés así, no entra nadie.");
  await expect(section(page)).toContainText("Apagada: puede entrar cualquiera que no esté baneado.");
  expect(await server.whitelist()).toEqual({ enabled: false, names: [] });
  await page.unroute("/api/servers/1/action");

  // Si la vacían con el diálogo abierto, el aviso aparece antes de confirmar.
  await server.addToWhitelist("Lunita22");
  await expect(names(page)).toHaveText(["Lunita22"]);
  await button(page, "Prender la lista blanca").click();
  await expect(dialog(page)).toContainText("Tiene 1 nombre: solo ese jugador va a poder entrar.");
  await server.removeFromWhitelist("Lunita22");
  await expect(dialog(page)).toContainText(EMPTY_WARNING);
  await dialog(page).getByRole("button", { name: "Prender" }).click();
  await expect(section(page)).toContainText("Prendida: solo pueden entrar los que figuran en ella.");
  expect(await server.whitelist()).toEqual({ enabled: true, names: [] });
});

test("agregar no pregunta y sirve aunque nunca haya jugado; un nombre inválido o repetido no se manda", async ({ page }) => {
  const sentActions = await recordActions(page);
  await page.goto("/servers/1/jugadores");
  await expect(newName(page)).toHaveAccessibleDescription("Aunque todavía no haya jugado. Letras sin tilde, números y _, hasta 16.");

  const invalid: [string, string][] = [
    ["Mate Amargo", "Un nombre solo lleva letras sin tilde, números y guiones bajos (_), sin espacios."],
    ["@a", "Un nombre solo lleva letras sin tilde, números y guiones bajos (_), sin espacios."],
    ["x".repeat(17), "El nombre es demasiado largo: puede tener hasta 16 caracteres y tiene 17."],
  ];
  for (const [text, problem] of invalid) {
    await newName(page).fill(text);
    await expect(newName(page)).toHaveAttribute("aria-invalid", "true");
    await expect(newName(page)).toHaveAccessibleDescription(problem);
    await button(page, "Agregar").click();
    await expect(newName(page)).toBeFocused();
  }
  await newName(page).fill("");
  await newName(page).press("Enter");
  await expect(newName(page)).toHaveAccessibleDescription("Escribí un nombre.");
  expect(await sentActions()).toEqual([]);

  await newName(page).fill(" Nuevo_22 ");
  await expect(newName(page)).toHaveAttribute("aria-invalid", "false");
  await newName(page).press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect(names(page)).toHaveText(["Nuevo_22"]);
  await expect(newName(page)).toHaveValue("");
  await newName(page).fill("lunita22");
  await button(page, "Agregar").click();
  // Si ya jugó, queda escrito como él.
  await expect(names(page)).toHaveText(["Nuevo_22", "Lunita22"]);

  await newName(page).fill("nuevo_22");
  await expect(newName(page)).toHaveAccessibleDescription("Nuevo_22 ya está en la lista blanca.");
  await newName(page).press("Enter");
  expect(await sentActions()).toEqual([
    { action: "whitelist.add", params: { name: "Nuevo_22" } },
    { action: "whitelist.add", params: { name: "lunita22" } },
  ]);
});

test("si después de agregar a alguien lo sacan desde otro lado, los controles siguen andando", async ({ page, server }) => {
  await page.goto("/servers/1/jugadores");
  await newName(page).fill("Nuevo_22");
  await newName(page).press("Enter");
  await expect(names(page)).toHaveText(["Nuevo_22"]);
  // Desde otra pestaña o la consola: la lista vuelve a estar como antes de agregarlo.
  await server.sendCommand("whitelist remove Nuevo_22");
  await expect(section(page)).toContainText("Todavía no hay nadie en la lista.");
  await expect(button(page, "Agregar")).toHaveAttribute("aria-disabled", "false");
  await expect(button(page, "Prender la lista blanca")).toHaveAttribute("aria-disabled", "false");
  await newName(page).fill("Nuevo_22");
  await newName(page).press("Enter");
  await expect(names(page)).toHaveText(["Nuevo_22"]);
});

test("sacar a alguien pregunta y avisa si está jugando; apagarla no pregunta", async ({ page, server }, testInfo) => {
  for (const name of ["MateAmargo", "ElZorro"]) await server.addToWhitelist(name);
  await server.setWhitelistEnabled(true);
  await page.goto("/servers/1/jugadores");
  await expect(section(page)).toContainText("Prendida: solo pueden entrar los que figuran en ella.");
  await expect(section(page)).toContainText("Lunita22 está jugando y no figura en la lista: no se lo echa, pero si sale no va a poder volver a entrar.");
  await expect(names(page)).toHaveText(["MateAmargo", "ElZorro"]);
  await section(page).screenshot({ path: testInfo.outputPath("lista.png") });

  await button(page, "Sacar a ElZorro de la lista blanca").click();
  await expect(dialog(page).getByRole("heading")).toHaveText("¿Sacar a ElZorro de la lista blanca?");
  await expect(dialog(page)).toContainText("Está jugando: no se lo echa, pero si sale no va a poder volver a entrar.");
  await dialog(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(button(page, "Sacar a ElZorro de la lista blanca")).toBeFocused();
  expect((await server.whitelist()).names).toEqual(["MateAmargo", "ElZorro"]);

  await page.keyboard.press("Enter");
  await expect(dialog(page)).not.toContainText("último nombre");
  await dialog(page).getByRole("button", { name: "Sacar" }).click();
  await expect(names(page)).toHaveText(["MateAmargo"]);
  await expect(section(page)).toContainText(
    "Lunita22 y ElZorro están jugando y no figuran en la lista: no se los echa, pero si salen no van a poder volver a entrar.",
  );
  expect((await server.players()).find(({ name }) => name === "ElZorro")?.status).toBe("online");

  // Sacar al último deja la lista prendida y vacía: la confirmación lo avisa.
  await button(page, "Sacar a MateAmargo de la lista blanca").click();
  await expect(dialog(page)).toContainText("Es el último nombre de la lista: si lo sacás, no va a poder entrar nadie.");
  await page.keyboard.press("Escape");

  await button(page, "Apagar la lista blanca").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(section(page)).toContainText("Apagada: puede entrar cualquiera que no esté baneado.");
  await expect(section(page)).not.toContainText("están jugando");
  await expect(names(page)).toHaveText(["MateAmargo"]);

  // Con la lista apagada, sacar a alguien dice que puede entrar igual, salvo que esté baneado.
  await button(page, "Sacar a MateAmargo de la lista blanca").click();
  await expect(dialog(page)).toContainText("Mientras la lista blanca esté apagada, puede entrar igual.");
  await expect(dialog(page)).not.toContainText("último nombre");
  await page.keyboard.press("Escape");
  await server.addToWhitelist("RompeTodo99");
  await button(page, "Sacar a RompeTodo99 de la lista blanca").click();
  await expect(dialog(page)).toContainText("Mientras la lista blanca esté apagada, esto no le cambia nada: igual no puede entrar, porque está baneado.");
});

test("con la lista blanca apagada, el resto del panel no la menciona", async ({ page }) => {
  const mentions = /lista blanca|whitelist/i;
  await page.goto("/servers/1");
  await expect(page.getByRole("region", { name: "Estado del server" })).toBeVisible();
  expect(await textOutside(page)).not.toMatch(mentions);
  await page.goto("/servers/1/consola");
  await expect.poll(async () => (await consoleTexts(page)).length).toBeGreaterThan(0);
  expect(await textOutside(page)).not.toMatch(mentions);
  for (const address of ["/servers/1/jugadores", "/servers/1/jugadores?jugador=ElZorro", "/servers/1/jugadores?jugador=RompeTodo99&filtro=baneados"]) {
    await page.goto(address);
    await expect(section(page)).toContainText("Apagada");
    expect(await textOutside(page)).not.toMatch(mentions);
  }
  // Tampoco los diálogos para echar o banear.
  for (const action of ["Echar", "Banear"]) {
    await page.goto("/servers/1/jugadores?jugador=ElZorro");
    await page.getByRole("group", { name: "Echar o banear" }).getByRole("button", { name: action, exact: true }).click();
    await expect(dialog(page)).toContainText("Sale del server");
    expect(await textOutside(page)).not.toMatch(mentions);
  }
});

test("con la lista prendida, echar a alguien que no figura dice que no va a poder volver a entrar", async ({ page, server }) => {
  await server.addToWhitelist("MateAmargo");
  await server.setWhitelistEnabled(true);
  const kick = () => page.getByRole("group", { name: "Echar o banear" }).getByRole("button", { name: "Echar", exact: true });
  await page.goto("/servers/1/jugadores?jugador=ElZorro");
  await kick().click();
  await expect(dialog(page)).toContainText("Sale del server y no va a poder volver a entrar: no está en la lista blanca.");
  await expect(dialog(page)).not.toContainText("puede volver a entrar cuando quiera");
  await page.keyboard.press("Escape");
  // El que figura puede volver.
  await page.goto("/servers/1/jugadores?jugador=MateAmargo");
  await kick().click();
  await expect(dialog(page)).toContainText("Sale del server, pero puede volver a entrar cuando quiera.");
});

test("con el server apagado no se puede cambiar y dice por qué; en solo lectura se ve, pero no se cambia", async ({ page, panel, server }) => {
  const sentActions = await recordActions(page);
  await server.addToWhitelist("MateAmargo");
  await kickEveryone(server);
  await server.stop();
  wait(server, 3);
  await page.goto("/servers/1/jugadores");
  await expect(section(page)).toContainText("El server está apagado. Prendelo desde el Inicio para cambiar la lista blanca.");
  // El campo se habilita cuando la pantalla responde: antes, un clic no probaría nada.
  await expect(newName(page)).toBeEnabled();
  for (const name of ["Prender la lista blanca", "Sacar a MateAmargo de la lista blanca", "Agregar"]) {
    await expect(button(page, name)).toHaveAttribute("aria-disabled", "true");
    // Queda enfocable, pero no hace nada.
    await button(page, name).click({ force: true });
  }
  await newName(page).fill("Nuevo_22");
  await newName(page).press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  expect(await sentActions()).toEqual([]);

  const readOnly = new SimulatedServer({ seed: 1, readOnly: true });
  await readOnly.addToWhitelist("Lunita22");
  await panel.stopAgent();
  await panel.startAgent(readOnly);
  await page.goto("/servers/1/jugadores");
  await expect(page.getByText("Solo lectura: desde acá podés mirar el server, pero no cambiar nada.")).toBeVisible();
  await expect(names(page)).toHaveText(["Lunita22"]);
  await expect(section(page)).toContainText("Apagada: puede entrar cualquiera que no esté baneado.");
  await expect(section(page).getByRole("button")).toHaveCount(0);
  await expect(newName(page)).toHaveCount(0);
});
