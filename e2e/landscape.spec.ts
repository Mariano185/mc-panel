import type { Page } from "@playwright/test";
import type { SimulatedServer } from "../agent/simulated-server.ts";
import { wait } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";

/** Cómo se llega a cada estado, y lo que tiene que decir la pantalla. */
const STATES: Record<string, { title: string; reach: (server: SimulatedServer) => Promise<void> }> = {
  prendido: { title: "Prendido", reach: async () => {} },
  guardando: { title: "Guardando el mundo…", reach: (server) => server.stop() },
  apagado: { title: "Apagado", reach: async (server) => { await server.stop(); wait(server, 10); } },
  prendiendo: { title: "Prendiendo…", reach: async (server) => { await STATES.apagado!.reach(server); await server.start(); } },
  "con problemas": { title: "Con problemas", reach: async (server) => { server.failNextStart(); await STATES.prendiendo!.reach(server); wait(server, 10); } },
};

async function turnOn(server: SimulatedServer) {
  while ((await server.status()).state !== "running") {
    await server.start().catch(() => {});
    wait(server, 10);
  }
}

const landscape = (page: Page) => page.getByRole("region", { name: "Estado del server" });
const texts = (page: Page) => landscape(page).locator("header");

/** El dibujo solo, sin los textos: así se compara lo que cuenta la escena. */
const drawing = (page: Page) => landscape(page).screenshot({ mask: [texts(page)] });

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`los cinco estados se distinguen (movimiento: ${reducedMotion})`, async ({ page, server, logIn }, testInfo) => {
    await page.emulateMedia({ reducedMotion });
    await logIn();
    const seen = new Set<string>();
    for (const [name, { title, reach }] of Object.entries(STATES)) {
      if (name === "prendido") await page.goto("/");
      else {
        await turnOn(server);
        await reach(server);
      }
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      if (reducedMotion === "no-preference") await page.waitForTimeout(2000);
      await landscape(page).screenshot({ path: testInfo.outputPath(`${name}.png`) });
      seen.add((await drawing(page)).toString("base64"));
    }
    expect(seen.size).toBe(5);
  });
}

test("con movimiento reducido la escena queda quieta y completa", async ({ page, logIn }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await logIn();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Prendido" })).toBeVisible();
  const before = await drawing(page);
  await page.waitForTimeout(700);
  expect((await drawing(page)).equals(before)).toBe(true);
  for (const part of ["sun", "cloud", "bird", "smoke", "house", "tree", "flowers", "pig"]) {
    await expect(landscape(page).locator(`.${part}`).first(), part).toBeInViewport();
  }
});

test("solo se animan transform y opacity, y con la pestaña oculta se detiene todo", async ({ page, server, logIn }) => {
  await logIn();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Prendido" })).toBeVisible();
  const animated = () =>
    page.evaluate(() => {
      const names = document.getAnimations().flatMap((animation) => (animation.effect as KeyframeEffect).getKeyframes().flatMap((frame) => Object.keys(frame)));
      return [...new Set(names)].filter((name) => !["offset", "computedOffset", "easing", "composite"].includes(name)).sort();
    });
  expect(await animated()).toEqual(["opacity", "transform"]);
  await server.stop();
  await expect(page.getByRole("heading", { name: "Guardando el mundo…" })).toBeVisible();
  expect(await animated()).toEqual(["opacity", "transform"]);

  const setHidden = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "hidden", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      return document.getAnimations().filter((animation) => animation instanceof CSSAnimation && animation.playState === "running").length;
    }, hidden);
  expect(await setHidden(true)).toBe(0);
  expect(await setHidden(false)).toBeGreaterThan(0);
});

test("el texto se lee sobre cualquier cielo", async ({ page, server, logIn }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await logIn();
  await page.goto("/");
  for (const { title, reach } of Object.values(STATES)) {
    await turnOn(server);
    await reach(server);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    const contrast = await texts(page).evaluate((element) => {
      const channels = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
      const luminance = (color: string) => {
        const [r, g, b] = channels(color).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const sky = [...document.querySelectorAll(".sky")].find((layer) => getComputedStyle(layer).opacity === "1")!;
      const ink = luminance(getComputedStyle(element).color);
      const stops = getComputedStyle(sky).backgroundImage.match(/rgb\([^)]+\)/g)!.map(luminance);
      return Math.min(...stops.map((stop) => (Math.max(ink, stop) + 0.05) / (Math.min(ink, stop) + 0.05)));
    });
    expect(contrast, title).toBeGreaterThanOrEqual(4.5);
  }
});

for (const width of [360, 768, 1360, 1920]) {
  test(`la escena entra bien a ${width} px y nada tapa el texto`, async ({ page, server, logIn }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await logIn();
    await page.goto("/");
    for (const [name, { title, reach }] of Object.entries(STATES)) {
      await turnOn(server);
      await reach(server);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await landscape(page).screenshot({ path: testInfo.outputPath(`${name}-${width}.png`) });
      const text = (await texts(page).boundingBox())!;
      for (const part of [".sun", ".moon", ".sign", ".bolt"]) {
        const box = (await landscape(page).locator(part).boundingBox())!;
        const shown = await landscape(page).locator(part).evaluate((element) => {
          for (let node: Element | null = element; node; node = node.parentElement) if (getComputedStyle(node).opacity === "0") return false;
          return true;
        });
        const overlaps = box.x < text.x + text.width && box.x + box.width > text.x && box.y < text.y + text.height && box.y + box.height > text.y;
        expect(shown && overlaps, `${part} sobre el texto en "${name}"`).toBe(false);
      }
      if (name === "con problemas") await expect(landscape(page).locator(".sign")).toBeInViewport({ ratio: 1 });
      if (name === "prendido") await expect(landscape(page).locator(".sun")).toBeInViewport({ ratio: 1 });
      if (name === "apagado") await expect(landscape(page).locator(".moon")).toBeInViewport({ ratio: 1 });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}

test("dice desde cuándo está así, y lo actualiza", async ({ page, server, logIn }) => {
  await logIn();
  await page.goto("/");
  await expect(landscape(page)).toContainText("Hace 4 h 56 min");
  await server.stop();
  await expect(landscape(page)).toContainText("Hace 1 s", { timeout: 3000 });
  await expect(landscape(page)).toContainText("Hace 2 s", { timeout: 3000 });
});

test("el login tiene la misma escena, de noche", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator(".landscape[data-state=stopped] .moon")).toBeInViewport();
  await expect(page.getByLabel("Contraseña")).toBeFocused();
});
