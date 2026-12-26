import type { Page } from "@playwright/test";
import type { ServerState } from "../agent/minecraft-server.ts";
import type { SimulatedServer } from "../agent/simulated-server.ts";
import { stopServer, wait } from "../test/panel.ts";
import { expect, test } from "./fixtures.ts";

/** Lo que dice la pantalla en cada estado, y cómo se llega desde un server prendido. */
const STATES: Record<ServerState, { title: string; reach: (server: SimulatedServer) => Promise<void> }> = {
  running: { title: "Prendido", reach: async () => {} },
  stopping: { title: "Guardando el mundo…", reach: (server) => stopServer(server) },
  stopped: { title: "Apagado", reach: async (server) => { await stopServer(server); wait(server, 10); } },
  starting: { title: "Prendiendo…", reach: async (server) => { await STATES.stopped.reach(server); await server.start(); } },
  problem: { title: "Con problemas", reach: async (server) => { server.failNextStart(); await STATES.starting.reach(server); wait(server, 10); } },
};

/** Pasa por los cinco estados, uno por uno, con la página abierta. */
async function throughStates(page: Page, server: SimulatedServer, check: (state: ServerState) => Promise<void>) {
  for (const state of Object.keys(STATES) as ServerState[]) {
    while ((await server.status()).state !== "running") {
      await server.start().catch(() => {});
      wait(server, 10);
    }
    await STATES[state].reach(server);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(STATES[state].title);
    await check(state);
  }
}

const landscape = (page: Page) => page.getByRole("region", { name: "Estado del server" });
const texts = (page: Page) => landscape(page).locator("header");

/** El dibujo solo, sin los textos ni los botones: así se compara lo que cuenta el paisaje. */
const drawing = (page: Page) => landscape(page).screenshot({ mask: [texts(page), landscape(page).getByRole("group")] });

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`los cinco estados se distinguen (movimiento: ${reducedMotion})`, async ({ page, server, logIn }, testInfo) => {
    await page.emulateMedia({ reducedMotion });
    await logIn();
    await page.goto("/servers/1");
    const seen = new Set<string>();
    await throughStates(page, server, async (state) => {
      if (reducedMotion === "no-preference") await page.waitForTimeout(2000);
      await landscape(page).screenshot({ path: testInfo.outputPath(`${state}.png`) });
      seen.add((await drawing(page)).toString("base64"));
    });
    expect(seen.size).toBe(5);
  });
}

test("con movimiento reducido el paisaje queda quieto y completo", async ({ page, logIn }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await logIn();
  await page.goto("/servers/1");
  await expect(page.getByRole("heading", { name: "Prendido" })).toBeVisible();
  const before = await drawing(page);
  await page.waitForTimeout(700);
  expect((await drawing(page)).equals(before)).toBe(true);
  for (const part of ["sun", "cloud", "bird", "smoke", "house", "tree", "flowers", "pig"]) {
    await expect(landscape(page).locator(`.${part}`).first(), part).toBeInViewport();
  }
  const puffs = await landscape(page).locator(".smoke").evaluateAll((all) => all.map((puff) => puff.getBoundingClientRect().top));
  expect(new Set(puffs).size).toBe(3);
});

test("solo se animan transform y opacity, y con la pestaña oculta se detiene todo", async ({ page, server, logIn }) => {
  await logIn();
  await page.goto("/servers/1");
  await expect(page.getByRole("heading", { name: "Prendido" })).toBeVisible();
  const animated = () =>
    page.evaluate(() => {
      const names = document.getAnimations()
        // El color del texto cambia de una vez, no se anima.
        .filter((animation) => Number(animation.effect!.getTiming().duration) > 1)
        .flatMap((animation) => (animation.effect as KeyframeEffect).getKeyframes().flatMap((frame) => Object.keys(frame)));
      return [...new Set(names)].filter((name) => !["offset", "computedOffset", "easing", "composite"].includes(name)).sort();
    });
  expect(await animated()).toEqual(["opacity", "transform"]);
  await stopServer(server);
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
  await page.goto("/servers/1");
  await throughStates(page, server, async (state) => {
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
    expect(contrast, state).toBeGreaterThanOrEqual(4.5);
  });
});

test("mientras cambia el cielo, el título se sigue leyendo", async ({ page, server, logIn }) => {
  await logIn();
  await page.goto("/servers/1");
  await throughStates(page, server, async (state) => {
    const lowest = await texts(page).evaluate(async (element) => {
      const channels = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
      const luminance = (color: number[]) => {
        const [r, g, b] = color.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      /** El color del cielo detrás del título, con todas las capas a medio aparecer. */
      const sky = () => {
        let mix = channels(getComputedStyle(document.querySelector(".landscape")!).backgroundColor);
        for (const layer of document.querySelectorAll(".sky")) {
          const { opacity, backgroundImage } = getComputedStyle(layer);
          const top = channels(/rgb\([^)]+\)/.exec(backgroundImage)![0]);
          mix = mix.map((value, i) => value * (1 - Number(opacity)) + top[i]! * Number(opacity));
        }
        return luminance(mix);
      };
      let min = Infinity;
      for (const end = performance.now() + 1800; performance.now() < end; await new Promise(requestAnimationFrame)) {
        const [ink, back] = [luminance(channels(getComputedStyle(element).color)), sky()];
        min = Math.min(min, (Math.max(ink, back) + 0.05) / (Math.min(ink, back) + 0.05));
      }
      return min;
    });
    // 3 es el mínimo para letras grandes.
    expect(lowest, state).toBeGreaterThanOrEqual(3);
  });
});

for (const width of [360, 768, 1024, 1360, 1920]) {
  test(`el paisaje entra bien a ${width} px y nada tapa el texto`, async ({ page, server, logIn }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await logIn();
    await page.goto("/servers/1");
    await throughStates(page, server, async (state) => {
      await landscape(page).screenshot({ path: testInfo.outputPath(`${state}-${width}.png`) });
      const text = (await texts(page).boundingBox())!;
      for (const part of [".sun", ".moon", ".sign", ".bolt"]) {
        const box = (await landscape(page).locator(part).boundingBox())!;
        const shown = await landscape(page).locator(part).evaluate((element) => {
          for (let node: Element | null = element; node; node = node.parentElement) if (getComputedStyle(node).opacity === "0") return false;
          return true;
        });
        const overlaps = box.x < text.x + text.width && box.x + box.width > text.x && box.y < text.y + text.height && box.y + box.height > text.y;
        expect(shown && overlaps, `${part} sobre el texto en "${state}"`).toBe(false);
      }
      if (state === "problem") await expect(landscape(page).locator(".sign")).toBeInViewport({ ratio: 1 });
      if (state === "running") await expect(landscape(page).locator(".sun")).toBeInViewport({ ratio: 1 });
      if (state === "stopped") await expect(landscape(page).locator(".moon")).toBeInViewport({ ratio: 1 });
    });
    for (const part of [".house", ".pig"]) await expect(landscape(page).locator(part).first()).toBeInViewport({ ratio: 1 });
    const trees = await landscape(page).locator(".tree").evaluateAll((all) => all.filter((tree) => tree.getBoundingClientRect().right > 0 && tree.getBoundingClientRect().left + 60 < innerWidth).length);
    expect(trees).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}

test("dice desde cuándo está así, y lo actualiza", async ({ page, server, logIn }) => {
  await logIn();
  await page.goto("/servers/1");
  await expect(landscape(page)).toContainText("Hace 4 h 56 min");
  await stopServer(server);
  await expect(landscape(page)).toContainText("Hace 1 s", { timeout: 3000 });
  await expect(landscape(page)).toContainText("Hace 2 s", { timeout: 3000 });
});

for (const viewport of [{ width: 360, height: 740 }, { width: 768, height: 1024 }, { width: 1360, height: 900 }]) {
  test(`el login tiene el mismo paisaje, de noche, a ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/login");
    await expect(page.getByLabel("Nombre")).toBeFocused();
    const card = (await page.locator("form").boundingBox())!;
    const moon = (await page.locator("[data-state=stopped] .moon").boundingBox())!;
    expect(moon.y).toBeGreaterThan(0);
    expect(moon.x + moon.width).toBeLessThanOrEqual(viewport.width);
    expect(moon.y + moon.height <= card.y || moon.x >= card.x + card.width).toBe(true);
    await expect(page.locator(".pig")).toBeInViewport({ ratio: 1 });
  });
}
