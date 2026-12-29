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
