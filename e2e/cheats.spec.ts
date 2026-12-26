import type { SimulatedServer } from "../agent/simulated-server.ts";
import { describeCheats } from "../src/lib/cheats.ts";
import { expect, test } from "./fixtures.ts";
import { idsShown, readAll, rows } from "./helpers.ts";

const ZONE = "Asia/Tokyo";
test.use({ timezoneId: ZONE });
test.beforeEach(async ({ logIn }) => logIn());

const everything = (server: SimulatedServer) => readAll((query) => server.cheatPage(query), describeCheats);

test("el historial de tramposos se lee entero, por día y desde lo último", async ({ page, server }) => {
  await page.goto("/servers/1");
  await page.getByRole("link", { name: "Tramposos", exact: true }).click();
  await expect(page).toHaveURL("/servers/1/tramposos");
  await expect(page.getByRole("heading", { name: "Historial de tramposos", level: 1 })).toBeVisible();
  const all = await everything(server);
  const older = page.getByRole("button", { name: "Ver más atrás" });
  await expect(rows(page).first()).toContainText("ElZorro sacó 10 bloques de diamante del creativo");
  while (await older.isVisible()) {
    const before = await rows(page).count();
    await older.click();
    await expect.poll(() => rows(page).count()).toBeGreaterThan(before);
  }
  await expect(page.getByText("El historial no se borra.")).toBeVisible();
  expect(await idsShown(page)).toEqual(all.map(({ id }) => id));
  // No se corta a los 30 días, como la bitácora.
  const { now } = await server.status();
  expect(now - all.at(-1)!.at).toBeGreaterThan(60 * 24 * 60 * 60 * 1000);
  const day = (at: number) => new Date(at).toLocaleDateString("es-AR", { timeZone: ZONE });
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveCount(new Set(all.map(({ at }) => day(at))).size);
});

test("se filtra por jugador y por tipo, y queda en la dirección", async ({ page, server }) => {
  const all = await everything(server);
  await page.goto("/servers/1/tramposos");
  await page.getByRole("combobox", { name: "Jugador" }).selectOption("Cactus_7");
  const wanted = all.filter(({ player }) => player === "Cactus_7").map(({ id }) => id);
  await expect.poll(() => idsShown(page)).toEqual(wanted.slice(0, 50));
  const modes = all.filter(({ player, text }) => player === "Cactus_7" && !text.startsWith("sacó")).map(({ id }) => id).slice(0, 50);
  await page.getByRole("button", { name: "Modo de juego" }).click();
  await expect(page).toHaveURL("/servers/1/tramposos?jugador=Cactus_7&ver=modo");
  await page.reload();
  await expect(page.getByRole("button", { name: "Modo de juego" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => idsShown(page)).toEqual(modes);
});

test("si sacó muchas cosas, están todas a un clic", async ({ page, server }) => {
  await page.goto("/servers/1/tramposos?ver=saco");
  await expect(page.getByRole("button", { name: "Lo que sacaron" })).toHaveAttribute("aria-pressed", "true");
  await expect(rows(page).filter({ hasText: "se pasó" })).toHaveCount(0);
  server.take("ElZorro", { gunpowder: 64, diamond: 32, oak_log: 16, beacon: 2, elytra: 1 });
  const row = rows(page).first();
  await expect(row).toContainText("ElZorro sacó 64 de pólvora, 32 diamantes, 16 troncos de roble y otras 2 cosas del creativo");
  const all = row.getByText("64 de pólvora, 32 diamantes, 16 troncos de roble, 2 faros y 1 par de élitros.");
  await expect(all).toBeHidden();
  await row.getByText("Ver cuáles").click();
  await expect(all).toBeVisible();
});

test("sin el plugin, la lista vacía no parece que nadie hizo trampa", async ({ page, server }) => {
  await page.goto("/servers/1/tramposos");
  const notice = page.getByRole("status").filter({ hasText: "plugin" });
  await expect(rows(page).first()).toBeVisible();
  await expect(notice).toHaveCount(0);
  server.losePlugin("not_loaded");
  await expect(notice).toHaveText("El server arrancó sin el plugin que anota las trampas: lo que hagan ahora no queda anotado.");
  await expect(rows(page).first()).toBeVisible();
  server.losePlugin("missing");
  await page.reload();
  await expect(notice).toHaveText("Falta el plugin que anota las trampas en este server: si alguien hizo alguna, no está acá.");
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText("No hay ninguna trampa anotada.")).toBeVisible();
});

test("una trampa nueva aparece sola", async ({ page, server }) => {
  await page.goto("/servers/1/tramposos");
  await expect(rows(page).first()).toContainText("ElZorro sacó 10 bloques de diamante del creativo");
  await server.sendCommand("gamemode creative Lunita22");
  await expect(rows(page).first()).toContainText("Lunita22 se pasó a creativo");
});
