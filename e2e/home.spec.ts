import type { Page } from "@playwright/test";
import { stopServer, wait } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";

const LABELS = ["TPS", "Memoria", "Procesador", "Jugadores"];
const indicator = (page: Page, label: string) => page.getByRole("group", { name: label });
const playing = (page: Page) => page.getByRole("region", { name: "Jugando ahora" });
const cheats = (page: Page) => page.getByRole("region", { name: "Historial de tramposos" });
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
  await expect(playing(page).getByRole("listitem")).toHaveText([/MateAmargo ?Hace 2 h 10 min/, /Lunita22 ?Hace 48 min/, /ElZorro en creativo ?Hace 12 min/]);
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

test("las últimas trampas están abajo a la derecha, por día, y las nuevas aparecen solas", async ({ page, server }) => {
  await page.goto("/servers/1");
  const items = cheats(page).getByRole("listitem");
  await expect(items).toHaveCount(5);
  await expect(items.first()).toContainText("ElZorro sacó 10 bloques de diamante del creativo");
  await expect(cheats(page).getByRole("heading", { level: 3 }).first()).toContainText(/^(Hoy|Ayer), /);
  const [here, log, now] = await Promise.all([cheats(page), activity(page), playing(page)].map((section) => section.boundingBox()));
  expect(here!.x).toBeGreaterThan(log!.x + log!.width);
  expect(here!.y).toBeGreaterThan(now!.y + now!.height);
  await server.sendCommand("gamemode creative Lunita22");
  await expect(items.first()).toContainText("Lunita22 quedó en creativo desde la consola");
  await cheats(page).getByRole("link", { name: "Ver todo" }).click();
  await expect(page).toHaveURL("/servers/1/tramposos");
});

test("en el celular las trampas van últimas: los días aparecen después de cargar y empujarían lo de abajo", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/servers/1");
  const tops = await Promise.all([playing(page), activity(page), cheats(page)].map(async (section) => (await section.boundingBox())!.y));
  expect(tops).toEqual(tops.toSorted((a, b) => a - b));
});

test("las últimas trampas siguen en el Inicio aunque sean de hace días", async ({ page, server }) => {
  await stopServer(server);
  wait(server, 5 * 24 * 60 * 60);
  await page.goto("/servers/1");
  await expect(cheats(page).getByRole("listitem")).toHaveCount(5);
  await expect(cheats(page).getByRole("heading", { level: 3 }).first()).toContainText(/^(Lunes|Martes|Miércoles|Jueves|Viernes|Sábado|Domingo), \d+ de /);
});

test("sin el plugin, el Inicio avisa que no se sabe si hubo trampas", async ({ page, server }) => {
  server.losePlugin("missing");
  await page.goto("/servers/1");
  await expect(cheats(page).getByRole("status")).toContainText("Falta el plugin que anota las trampas");
  await expect(cheats(page).getByRole("listitem")).toHaveCount(0);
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
