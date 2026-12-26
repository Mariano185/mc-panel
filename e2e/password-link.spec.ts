import { expect, test } from "./fixtures.ts";

test("de crear el enlace a entrar con la contraseña nueva", async ({ page, browser, logIn }) => {
  await logIn();
  await page.goto("/cuentas");
  await page.getByRole("button", { name: "Crear un enlace para que TintaRoja cambie la contraseña" }).click();
  await expect(page.getByRole("heading", { name: "Mandale este enlace a TintaRoja" })).toBeVisible();

  const friend = await (await browser.newContext()).newPage();
  await friend.goto(await page.getByRole("textbox", { name: "Enlace" }).inputValue());
  await expect(friend.getByRole("heading", { name: "Contraseña nueva para TintaRoja" })).toBeVisible();
  await friend.getByLabel("Contraseña").fill("lunallena123");
  await friend.getByRole("button", { name: "Cambiar la contraseña" }).click();
  await friend.getByLabel("Nombre").fill("TintaRoja");
  await friend.getByLabel("Contraseña").fill("lunallena123");
  await friend.getByRole("button", { name: "Entrar" }).click();
  await expect(friend.getByRole("heading", { name: "Mis servers" })).toBeVisible();
});
