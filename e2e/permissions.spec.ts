import type { Page } from "@playwright/test";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { DEMO_MEMBER } from "../src/lib/demo.ts";
import { saveMember } from "../src/lib/members.ts";
import { NOTHING, type Permissions } from "../src/lib/permissions.ts";
import { expect, test } from "./fixtures.ts";

/** Entra como el miembro de la demo, con esos permisos. */
async function logInWith(page: Page, panel: { url: string; accounts: string; cookie: (now?: number, name?: string) => string }, can: Partial<Permissions>) {
  const db = openAccounts(panel.accounts);
  const { id } = db.prepare("SELECT id FROM accounts WHERE name = ?").get(DEMO_MEMBER) as { id: number };
  saveMember(db, 1, id, { ...NOTHING, ...can });
  db.close();
  const [name, value] = panel.cookie(undefined, DEMO_MEMBER).split("=") as [string, string];
  await page.context().addCookies([{ name, value, url: panel.url }]);
}

const power = (page: Page) => page.getByRole("group", { name: "Prender y apagar" });
const commandLine = (page: Page) => page.getByRole("form", { name: "Mandar un comando" });
const onPlayer = (page: Page) => page.getByRole("group", { name: "Echar o banear" });
const readOnly = (page: Page) => page.getByText("Solo lectura", { exact: false });

test("con prender y apagar se ven esos botones, y ninguno de lo demás", async ({ page, panel, server }) => {
  await logInWith(page, panel, { players: true, console: true, power: true });
  await page.goto("/servers/1/jugadores?jugador=Lunita22");
  await expect(page.getByRole("heading", { name: "Lunita22" })).toBeVisible();
  await expect(onPlayer(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Lista blanca" }).getByRole("button")).toHaveCount(0);
  await page.goto("/servers/1/consola");
  await expect(page.getByRole("region", { name: "Líneas del registro" })).toContainText("MateAmargo joined the game");
  await expect(commandLine(page)).toHaveCount(0);

  await page.goto("/servers/1");
  await expect(readOnly(page)).toHaveCount(0);
  await power(page).getByRole("button", { name: "Apagar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Apagar" }).click();
  await expect(page.getByRole("timer")).toBeVisible();
  expect((await server.status()).shutdown?.restart).toBe(false);
});

test("con manejar jugadores se puede echar y tocar la lista blanca, y nada de lo demás", async ({ page, panel, server }) => {
  await logInWith(page, panel, { moderate: true });
  await page.goto("/servers/1");
  await expect(page.getByRole("link", { name: "Ver a ElZorro" })).toBeVisible();
  await expect(power(page)).toHaveCount(0);
  await page.getByRole("link", { name: "Ver a ElZorro" }).click();
  await expect(page.getByRole("button", { name: "Prender la lista blanca" })).toBeEnabled();
  await onPlayer(page).getByRole("button", { name: "Echar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Echar" }).click();
  await expect(page.getByRole("complementary")).toContainText("Desconectado");
  expect((await server.status()).playersOnline).toBe(2);
});

test("con mandar comandos se escribe en la consola, y stop explica qué falta", async ({ page, panel, server }) => {
  await logInWith(page, panel, { commands: true });
  await page.goto("/servers/1");
  await expect(power(page)).toHaveCount(0);
  await page.goto("/servers/1/consola");
  const field = commandLine(page).getByRole("textbox", { name: "Comando" });
  await expect(field).toHaveAccessibleDescription("Se manda sin confirmar. Para stop y restart hace falta también el permiso de prender y apagar.");
  await field.fill("say hola");
  await field.press("Enter");
  await expect(page.getByRole("region", { name: "Líneas del registro" })).toContainText("[Server] hola");
  await field.fill("stop");
  await field.press("Enter");
  await expect(commandLine(page).getByRole("alert")).toHaveText("Para apagar o reiniciar hace falta también el permiso de prender y apagar.");
  expect((await server.status()).shutdown).toBeNull();
});

test("con el server apagado, a quien no lo puede prender no se le dice que lo prenda", async ({ page, panel, server }) => {
  await server.kick("ElZorro");
  await server.kick("Lunita22");
  await server.kick("MateAmargo");
  await server.stop();
  for (let i = 0; i < 5; i++) server.tick();
  await logInWith(page, panel, { moderate: true, commands: true });
  await page.goto("/servers/1");
  await expect(page.getByRole("region", { name: "Estado del server" })).toContainText(/Nadie puede entrar$/);
  await page.goto("/servers/1/consola");
  await expect(commandLine(page)).toContainText("El server está apagado. Tiene que estar prendido para mandar comandos.");
});
