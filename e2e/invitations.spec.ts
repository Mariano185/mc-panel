import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const NOTE = "¿Para quién es?";

/** Invita a alguien desde Cuentas y devuelve el enlace. */
async function invite(page: Page, who: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Cuentas" }).click();
  await page.getByRole("button", { name: "Invitar a alguien" }).click();
  await expect(page.getByLabel(NOTE)).toBeFocused();
  await page.keyboard.type(who);
  await page.getByRole("button", { name: "Crear invitación" }).click();
  return page.getByRole("textbox", { name: "Enlace" }).inputValue();
}

test("de invitar a alguien hasta que ve Mis servers vacío", async ({ page, browser, logIn }) => {
  await logIn();
  const link = await invite(page, "Tincho");
  await expect(page.getByRole("heading", { name: "Mandale este enlace a Tincho" })).toBeVisible();
  // Recargar no crea otra invitación, y el enlace ya no está.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Invitaciones sin usar" })).toBeVisible();
  await expect(page.getByText("Para Tincho")).toHaveCount(1);
  await expect(page.getByRole("textbox")).toHaveCount(0);

  const guest = await (await browser.newContext()).newPage();
  await guest.goto(link);
  await guest.getByLabel("Tu nombre").fill("Tincho_7");
  const password = guest.getByLabel("Contraseña");
  await password.pressSequentially("lunallena12");
  await expect(guest.getByText("Falta 1 letra para llegar a 12.")).toBeVisible();
  await password.press("3");
  await expect(guest.getByText("Bien, alcanza.")).toBeVisible();
  await guest.getByRole("button", { name: "Crear mi cuenta" }).click();
  await expect(guest.getByRole("heading", { name: "Mis servers" })).toBeVisible();
  await expect(guest.getByText("Todavía no estás en ningún server.")).toBeVisible();
  await expect(guest.getByRole("navigation").getByRole("link")).toHaveText(["Mis servers", "Mi cuenta"]);

  await page.reload();
  await expect(page.getByText("Tincho_7")).toBeVisible();
  await expect(page.getByText("Para Tincho")).toHaveCount(0);
});

// Sin HTTPS el navegador no da el portapapeles: hay que copiar igual.
for (const secure of [true, false]) {
  test(`el enlace se copia con un botón${secure ? "" : ", también sin HTTPS"}`, async ({ page, context, logIn }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    if (!secure) await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
    await logIn();
    const link = await invite(page, "Tincho");
    await page.getByRole("button", { name: "Copiar" }).click();
    await expect(page.getByRole("button", { name: "Copiado" })).toBeVisible();
    await page.getByRole("link", { name: "Listo" }).click();
    await page.getByRole("button", { name: "Invitar a alguien" }).click();
    await expect(page.getByLabel(NOTE)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+v");
    // Se corta en 40 letras, que es lo que entra ahí.
    await expect(page.getByLabel(NOTE)).toHaveValue(link.slice(0, 40));
  });
}
