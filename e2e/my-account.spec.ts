import { expect, test } from "./fixtures.ts";

test("al cerrar otra sesión, la pantalla que tenía abierta va al login en el momento", async ({ page, browser, panel, logIn }) => {
  const other = await browser.newContext();
  const [name, value] = panel.cookie().split("=") as [string, string];
  await other.addCookies([{ name, value, url: panel.url }]);
  const open = await other.newPage();
  await open.goto(`${panel.url}/servers/1`);
  await expect(open.getByRole("heading", { name: "Prendido" })).toBeVisible();

  await logIn();
  await page.goto("/cuenta");
  await page.getByRole("button", { name: "Cerrar la de Un navegador" }).click();
  await expect(page.getByText("Es esta")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Cerrar la de/ })).toHaveCount(0);
  await expect(open).toHaveURL(`${panel.url}/login`);
});
