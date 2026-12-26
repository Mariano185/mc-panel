import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

/** El código que muestra la demo, que hace de celular. */
const shownCode = async (page: Page) => /código ahora es (\d{6})/.exec(await page.getByText("el código ahora es").innerText())![1]!;

test("activar el código, y entrar con él", async ({ page }) => {
  const logIn = async () => {
    await page.goto("/login");
    await page.getByLabel("Nombre").fill("TintaRoja");
    await page.getByLabel("Contraseña").fill("demo");
    await page.getByRole("button", { name: "Entrar" }).click();
  };
  await logIn();
  await page.getByRole("link", { name: "Mi cuenta" }).click();
  await page.getByLabel("Tu contraseña, para activarlo").fill("demo");
  await page.getByRole("button", { name: "Activar" }).click();
  await expect(page.getByRole("img", { name: "QR para la app de códigos" })).toBeVisible();
  await page.getByLabel("Código", { exact: true }).fill("000000");
  await page.getByRole("button", { name: "Activar" }).click();
  await expect(page.getByRole("alert")).toContainText("Ese código no es");
  await page.getByLabel("Código", { exact: true }).fill(await shownCode(page));
  await page.getByRole("button", { name: "Activar" }).click();
  await expect(page.getByText("Está activado.")).toBeVisible();
  await page.getByRole("button", { name: "Salir" }).click();

  await logIn();
  await expect(page.getByRole("heading", { name: "Falta el código" })).toBeVisible();
  await page.getByLabel("Código", { exact: true }).fill(await shownCode(page));
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Mis servers" })).toBeVisible();
});
