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
  await page.getByRole("combobox", { name: "Quién" }).selectOption("Cactus_7");
  const wanted = all.filter(({ player }) => player === "Cactus_7").map(({ id }) => id);
  await expect.poll(() => idsShown(page)).toEqual(wanted.slice(0, 50));
  const modes = all.filter(({ player, text }) => player === "Cactus_7" && /^(se pasó|volvió|entró)/.test(text)).map(({ id }) => id).slice(0, 50);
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

test("los bloques que alguien puso y rompió están solo en la pantalla completa, con el detalle a un clic", async ({ page, server }) => {
  server.build("ElZorro", { placed: { glass: 12 }, broken: { stone: 10 } });
  server.build("ElZorro", { placed: {}, broken: { stone: 20, dirt: 4 } });
  await server.sendCommand("gamemode survival ElZorro");
  await page.goto("/servers/1");
  const recent = page.getByRole("region", { name: "Historial de tramposos" }).getByRole("listitem");
  await expect(recent.first()).toContainText("ElZorro volvió a supervivencia");
  await expect(recent.nth(1)).toContainText("ElZorro sacó 10 bloques de diamante");
  await expect(recent.filter({ hasText: "rompió" })).toHaveCount(0);

  await page.goto("/servers/1/tramposos");
  await page.getByRole("button", { name: "Bloques" }).click();
  await expect(page).toHaveURL("/servers/1/tramposos?ver=bloques");
  const row = rows(page).first();
  await expect(row).toContainText("ElZorro rompió 34 bloques y puso 12 en creativo");
  const detail = row.getByText("Rompió 30 de piedra y 4 de tierra. Puso 12 de vidrio.");
  await expect(detail).toBeHidden();
  await row.getByText("Ver cuáles").click();
  await expect(detail).toBeVisible();
});

test("el op y los comandos se ven juntos, y se encuentran por quien los recibió", async ({ page, server }) => {
  await page.goto("/servers/1/tramposos");
  await page.getByRole("button", { name: "Op y comandos" }).click();
  await expect(page).toHaveURL("/servers/1/tramposos?ver=comandos");
  await expect(rows(page).first()).toContainText(" usó /");
  await server.sendCommand("op Cactus_7");
  await expect(rows(page).first()).toContainText("Cactus_7 recibió op desde la consola");
  server.setOp("Cactus_7", false, "MateAmargo");
  server.useCommand("MateAmargo", { command: "give", args: "@s golden_apple 3" });
  await expect(rows(page).first()).toContainText("MateAmargo usó /give para darse 3 manzanas doradas");
  await page.getByRole("combobox", { name: "Quién" }).selectOption("Cactus_7");
  await expect(rows(page).first()).toContainText("MateAmargo le sacó el op a Cactus_7");
  await expect(rows(page)).toHaveCount(2);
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
  await expect(rows(page).first()).toContainText("Lunita22 quedó en creativo desde la consola");
});
