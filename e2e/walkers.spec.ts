import type { Page } from "@playwright/test";
import { stopServer } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";

const walker = (page: Page, name: string) => page.getByRole("button", { name: `Hacer saltar a ${name}` });
const walkers = (page: Page) => page.getByRole("button", { name: /^Hacer saltar a / });
const positions = (page: Page) => walkers(page).evaluateAll((all) => all.map((button) => button.getBoundingClientRect().left));
/** Avanza lo que duran las entradas y las caídas del cielo. */
const settle = (page: Page) => page.waitForTimeout(1200);
const list = (page: Page) => page.getByRole("region", { name: "Jugando ahora" });

test.beforeEach(async ({ logIn }) => logIn());

test("hay un muñequito por cada conectado, con su nombre, y también una lista", async ({ page }) => {
  await page.goto("/servers/1");
  await expect(walkers(page)).toHaveCount(3);
  for (const name of ["MateAmargo", "Lunita22", "ElZorro"]) {
    await expect(walker(page, name)).toBeVisible();
    await expect(list(page).getByText(name)).toBeVisible();
  }
  await expect(list(page).getByRole("listitem")).toHaveCount(3);
});

test("entran y salen junto con los jugadores", async ({ page, server }) => {
  await page.goto("/servers/1");
  await expect(walkers(page)).toHaveCount(3);
  server.join("Cactus_7");
  await expect(walker(page, "Cactus_7")).toBeVisible();
  await expect(list(page).getByText("Cactus_7")).toBeVisible();
  await server.kick("ElZorro");
  await expect(list(page).getByText("ElZorro")).toBeHidden();
  await expect(walker(page, "ElZorro")).toBeHidden();
  await stopServer(server);
  await expect(walkers(page)).toHaveCount(0);
  await expect(list(page).getByRole("listitem")).toHaveCount(0);
});

test("solo cae del cielo el que entra, y no aparece el cartel si hay lugar", async ({ page, server }) => {
  await page.goto("/servers/1");
  await expect(walkers(page)).toHaveCount(3);
  const falling = () => page.evaluate(() => document.getAnimations().filter((animation) => (animation as CSSAnimation).animationName === "walker-arrives").length);
  expect(await falling()).toBe(0);
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (/y \d+ más/.test(document.querySelector("main")!.textContent!)) document.title = "apareció el cartel";
    }).observe(document.querySelector("main")!, { childList: true, subtree: true, characterData: true });
  });
  server.join("Cactus_7");
  await expect.poll(falling, { intervals: [50] }).toBe(1);
  await settle(page);
  expect(await page.title()).not.toBe("apareció el cartel");
});

test("caminan sin pisarse ni salirse de la pantalla", async ({ page, server }) => {
  server.join("Cactus_7");
  server.join("PampaDev");
  await page.goto("/servers/1");
  await expect(walkers(page)).toHaveCount(5);
  const { left: floorLeft, right: floorRight } = await page.locator(".landscape").evaluate((element) => element.getBoundingClientRect());
  // Uno solo puede pasarse casi todo este rato descansando: se mira entre todos.
  const places = new Set<number>();
  for (let i = 0; i < 25; i++) {
    const boxes = await walkers(page).evaluateAll((all) => all.map((button) => button.getBoundingClientRect()).map(({ left, right }) => ({ left, right })));
    boxes.sort((a, b) => a.left - b.left);
    boxes.forEach(({ left, right }, j) => {
      expect(left).toBeGreaterThanOrEqual(floorLeft);
      expect(right).toBeLessThanOrEqual(floorRight);
      if (boxes[j + 1]) expect(boxes[j + 1]!.left).toBeGreaterThan(right);
    });
    for (const { left } of boxes) places.add(Math.round(left));
    await page.waitForTimeout(200);
  }
  expect(places.size).toBeGreaterThan(15);
});

test("si no entran todos, un cartel dice cuántos faltan", async ({ page, server }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  server.join("Cactus_7");
  server.join("PampaDev");
  await page.goto("/servers/1");
  await expect(walkers(page)).toHaveCount(3);
  await expect(page.getByText("y 2 más")).toBeVisible();
  await expect(list(page).getByRole("listitem")).toHaveCount(5);
});

test("el globito muestra el chat como texto, y corta lo largo", async ({ page, server }) => {
  await page.goto("/servers/1");
  await expect(walkers(page)).toHaveCount(3);
  server.chat("Lunita22", "<img src=x onerror=alert(1)> <b>hola</b> 🧉👩‍🚀");
  const bubble = page.getByText("<b>hola</b>");
  await expect(bubble).toHaveText("<img src=x onerror=alert(1)> <b>hola</b> 🧉👩‍🚀");
  await expect(page.locator("main img")).toHaveCount(0);

  server.chat("ElZorro", "un mensaje larguísimo ".repeat(12));
  const long = page.getByText("un mensaje larguísimo");
  await expect(long).toBeVisible();
  const { width, overflow, cut } = await long.evaluate((element) => ({ width: element.getBoundingClientRect().width, overflow: getComputedStyle(element).textOverflow, cut: element.scrollWidth > element.clientWidth }));
  expect(width).toBeLessThanOrEqual(230);
  expect([overflow, cut]).toEqual(["ellipsis", true]);
  await expect(long).toBeHidden({ timeout: 8000 });
});

test("al hacerles clic, saltan", async ({ page }) => {
  await page.goto("/servers/1");
  const button = walker(page, "MateAmargo");
  await expect(button).toBeVisible();
  await settle(page);
  // Si justo está saltando solo, un salto dura menos que estas miradas: la más baja es el piso.
  const heights: number[] = [];
  for (let i = 0; i < 8; i++) {
    heights.push((await button.boundingBox())!.y);
    await page.waitForTimeout(100);
  }
  const ground = Math.max(...heights);
  await button.click({ force: true });
  await expect.poll(async () => (await button.boundingBox())!.y, { intervals: [30] }).toBeLessThan(ground - 15);
  await expect.poll(async () => Math.abs((await button.boundingBox())!.y - ground)).toBeLessThan(4);
});

const heightOf = async (page: Page, name: string) => (await walker(page, name).boundingBox())!.y;
const sign = (page: Page) => page.locator(".landscape").getByText("en creativo");

test("quien está en creativo vuela, con un cartel que lo dice, y baja al volver", async ({ page, server }) => {
  await page.goto("/servers/1");
  await expect(sign(page)).toHaveCount(1);
  await expect.poll(async () => (await heightOf(page, "Lunita22")) - (await heightOf(page, "ElZorro"))).toBeGreaterThan(45);
  await server.sendCommand("gamemode creative Lunita22");
  await expect(sign(page)).toHaveCount(2);
  await expect.poll(async () => (await heightOf(page, "MateAmargo")) - (await heightOf(page, "Lunita22"))).toBeGreaterThan(45);
  for (const name of ["Lunita22", "ElZorro"]) await server.sendCommand(`gamemode survival ${name}`);
  await expect(sign(page)).toHaveCount(0);
  await expect.poll(async () => Math.abs((await heightOf(page, "MateAmargo")) - (await heightOf(page, "Lunita22")))).toBeLessThan(5);
});

test("con movimiento reducido, quien está en creativo queda quieto en el aire", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/servers/1");
  await expect(sign(page)).toBeVisible();
  const height = await heightOf(page, "ElZorro");
  expect((await heightOf(page, "Lunita22")) - height).toBeGreaterThan(45);
  await page.waitForTimeout(2000);
  expect(await heightOf(page, "ElZorro")).toBe(height);
});

test("con movimiento reducido están todos, quietos", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/servers/1");
  await expect(walkers(page)).toHaveCount(3);
  const before = await positions(page);
  await page.waitForTimeout(3000);
  expect(await positions(page)).toEqual(before);
});

function setHidden(page: Page, hidden: boolean) {
  return page.evaluate((value) => {
    Object.defineProperty(document, "hidden", { value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

test("con la pestaña oculta dejan de caminar, y al volver nadie salta de lugar", async ({ page, server }) => {
  await page.goto("/servers/1");
  await expect(walkers(page)).toHaveCount(3);
  await page.waitForTimeout(2500);
  await setHidden(page, true);
  // Lo que ya habían empezado a caminar lo terminan.
  await page.waitForTimeout(6000);
  const before = await positions(page);
  await page.waitForTimeout(2500);
  expect(await positions(page)).toEqual(before);

  for (const name of ["MateAmargo", "Lunita22", "ElZorro"]) await server.kick(name);
  await expect(list(page)).toContainText("No hay nadie conectado.");
  await setHidden(page, false);
  for (let i = 0; i < 8; i++) {
    for (const left of await positions(page)) expect(Math.min(...before.map((x) => Math.abs(x - left)))).toBeLessThan(5);
    await page.waitForTimeout(50);
  }
  await expect(walkers(page)).toHaveCount(0);
});
