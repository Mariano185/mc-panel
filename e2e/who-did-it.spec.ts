import { DEMO_MEMBER } from "../src/lib/demo.ts";
import { expect, test } from "./fixtures.ts";
import { pageAs, rows } from "./helpers.ts";

test("lo que hacen dos cuentas aparece sin recargar en el Inicio y en la Bitácora, con quién fue", async ({ page, browser, panel, logIn, server }) => {
  await logIn();
  await page.goto("/servers/1");
  const home = page.getByRole("region", { name: "Bitácora" }).getByRole("listitem");
  await expect(home.first()).toContainText("ElZorro entró");

  const member = await pageAs(browser, panel, DEMO_MEMBER);
  await member.goto("/servers/1/bitacora");
  await expect(rows(member).first()).toContainText("ElZorro entró");

  // El dueño echa a alguien y el miembro lo ve; después el miembro apaga y lo ve el dueño.
  await page.getByRole("link", { name: "Ver a Lunita22" }).click();
  await page.getByRole("button", { name: "Echar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Echar" }).click();
  await expect(rows(member).first()).toContainText("MateAmargo echó a Lunita22");

  await page.goto("/servers/1");
  await member.goto("/servers/1");
  await member.getByRole("button", { name: "Apagar" }).click();
  await member.getByRole("alertdialog").getByRole("button", { name: "Apagar" }).click();
  await expect(home.first()).toContainText("ElZorro apagó el server");
  for (let i = 0; i < 15; i++) server.tick();
  await expect(home.first()).toContainText("El server se apagó");

  // Una caída no la pidió nadie: se dice de otra manera.
  await page.getByRole("button", { name: "Prender" }).click();
  await expect(home.first()).toContainText("MateAmargo prendió el server");
  for (let i = 0; i < 6; i++) server.tick();
  await expect(home.filter({ hasText: "El server quedó listo" }).first()).toBeVisible();
  server.crash();
  await expect(home.first()).toContainText("El server se cayó");
});

test("lo que una cuenta da desde la consola aparece en el historial de tramposos de los demás, y no parece un jugador", async ({ page, browser, panel, logIn }) => {
  const member = await pageAs(browser, panel, DEMO_MEMBER);
  await member.goto("/servers/1/tramposos");
  await expect(rows(member).first()).toContainText("ElZorro sacó 10 bloques de diamante");

  await logIn();
  await page.goto("/servers/1/consola");
  const field = page.getByRole("textbox", { name: "Comando" });
  await field.fill("/give Lunita22 diamond 3");
  await field.press("Enter");
  await expect(rows(member).first()).toContainText("La cuenta MateAmargo usó /give para darle 3 diamantes a Lunita22, desde el panel");
  await expect(rows(member).first().locator("strong")).toHaveCount(0);
  await expect(rows(member).filter({ hasText: "MateAmargo usó /give para darle 3 diamantes a Lunita22" })).toHaveCount(1);
  await field.fill("gamemode creative Lunita22");
  await field.press("Enter");
  await expect(rows(member).first()).toContainText("Lunita22 quedó en creativo por la cuenta MateAmargo, desde el panel");

  // Se encuentra también por la cuenta.
  await member.getByRole("combobox", { name: "Quién" }).selectOption("MateAmargo");
  await expect(rows(member).first()).toContainText("Lunita22 quedó en creativo por la cuenta MateAmargo");
});
