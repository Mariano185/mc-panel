import type { Page } from "@playwright/test";
import { stopServer, wait } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";

const LABELS = ["TPS", "Memoria", "Procesador", "Jugadores"];
const indicator = (page: Page, label: string) => page.getByRole("group", { name: label });
const playing = (page: Page) => page.getByRole("region", { name: "Jugando ahora" });
const activity = (page: Page) => page.getByRole("region", { name: "Bitácora" });

const ZONE = "Asia/Tokyo";
test.use({ timezoneId: ZONE });
test.beforeEach(async ({ logIn }) => logIn());

test("los números son los del agente y cambian solos", async ({ page, server }) => {
  const es = (value: number | null) => String(value).replace(".", ",");
  await page.goto("/servers/1");
  for (let i = 0; i < 3; i++) {
    const { tps, memoryMb, cpuPercent } = (await server.recentMetrics()).at(-1)!;
    const { playersOnline } = await server.status();
    await expect(indicator(page, "TPS")).toHaveText(new RegExp(`^TPS${es(tps)} ?de 20`));
    await expect(indicator(page, "Memoria")).toHaveText(new RegExp(`^Memoria${es(Math.round((memoryMb / 1024) * 10) / 10)} ?de 4 GB`));
    await expect(indicator(page, "Procesador")).toHaveText(new RegExp(`^Procesador${cpuPercent} ?%`));
    await expect(indicator(page, "Jugadores")).toHaveText(new RegExp(`^Jugadores${playersOnline} ?de 20`));
    // El punto del gráfico marca lo mismo que el número, aunque el reloj del navegador venga atrasado.
    const dot = indicator(page, "Procesador").locator("[data-now]");
    await expect.poll(() => dot.evaluate((element) => Math.round(100 - Number.parseFloat(element.style.top)))).toBe(cpuPercent);
    if (i === 0) server.join("Cactus_7");
    wait(server, 2);
  }
});

test("con el server apagado hay una raya, no un cero, y el gráfico queda cortado", async ({ page, server }) => {
  await page.goto("/servers/1");
  const lines = indicator(page, "TPS").locator("[data-line]");
  await expect(lines).toHaveCount(1);
  await stopServer(server);
  wait(server, 3);
  for (const label of LABELS) {
    await expect(indicator(page, label)).toContainText("—");
    await expect(indicator(page, label)).not.toContainText(/\d/);
  }
  await expect(playing(page)).toContainText("El server no está prendido, así que no hay nadie.");

  wait(server, 300);
  await server.start();
  wait(server, 10);
  await expect(indicator(page, "TPS")).toContainText("de 20");
  await expect(lines).toHaveCount(2);
  await page.reload();
  await expect(lines).toHaveCount(2);
});

test("dice quién juega y desde cuándo, y avisa si no juega nadie", async ({ page, server }) => {
  await page.goto("/servers/1");
  await expect(playing(page).getByRole("listitem")).toHaveText([/MateAmargo ?Hace 2 h 10 min/, /Lunita22 ?Hace 48 min/, /ElZorro ?Hace 12 min/]);
  for (const name of ["MateAmargo", "Lunita22", "ElZorro"]) await server.kick(name);
  await expect(playing(page)).toContainText("No hay nadie conectado.");
});

test("la bitácora se va sumando arriba y no se pierde al recargar", async ({ page, server }) => {
  await page.goto("/servers/1");
  const items = activity(page).getByRole("listitem");
  await expect(items.first()).toContainText("ElZorro entró");
  server.join("Cactus_7");
  server.chat("Cactus_7", "esto no va en la bitácora");
  await expect(items.first()).toContainText("Cactus_7 entró");
  server.crash();
  await expect(items.first()).toContainText("El server se cayó");
  wait(server, 6);
  await expect(activity(page)).toContainText("El server se cayó y volvió solo");
  await expect(activity(page)).not.toContainText("esto no va en la bitácora");

  const before = await items.allInnerTexts();
  await page.reload();
  await expect(items).toHaveText(before.map((text) => text.replace(/\s+/g, " ")));
  const { at } = (await server.activity()).findLast(({ kind }) => kind === "crashed")!;
  await expect(items.first()).toContainText(new Date(at).toLocaleTimeString("es-AR", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }));
});

for (const width of [1360, 360]) test(`lo nuevo no mueve el resto de golpe a ${width} px`, async ({ page, server }) => {
  await page.setViewportSize({ width, height: 800 });
  await page.goto("/servers/1");
  const item = activity(page).getByRole("listitem").filter({ hasText: "ElZorro entró" });
  await expect(item).toBeVisible();
  // Lo más rápido que se movió ese renglón, en píxeles por milisegundo.
  await item.evaluate((element) => {
    const watched = Object.assign(window, { topSpeed: 0 });
    let last = { time: performance.now(), top: element.getBoundingClientRect().top };
    const look = (time: number) => {
      const { top } = element.getBoundingClientRect();
      if (time > last.time) watched.topSpeed = Math.max(watched.topSpeed, Math.abs(top - last.top) / (time - last.time));
      last = { time, top };
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const top = async () => (await item.boundingBox())!.y;
  const start = await top();
  server.join("Cactus_7");
  // Baja un renglón de la lista y, si está abajo de los jugadores, también el que se sumó ahí.
  await expect.poll(top).toBeCloseTo(start + (width === 360 ? 40 + 53 : 40), -1);
  await server.kick("Cactus_7");
  await expect.poll(top).toBeCloseTo(start + 80, -1);
  expect(await page.evaluate(() => (window as unknown as { topSpeed: number }).topSpeed)).toBeLessThan(1.5);
});
