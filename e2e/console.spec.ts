import type { Locator, Page } from "@playwright/test";
import type { SimulatedServer } from "../agent/simulated-server.ts";
import { expect, test } from "./fixtures.ts";

const log = (page: Page) => page.getByRole("region", { name: "Líneas del registro" });
const lines = (page: Page) => log(page).getByRole("listitem");
const filter = (page: Page, name: string) => page.getByRole("group", { name: "Qué mostrar" }).getByRole("button", { name, exact: true });
const search = (page: Page) => page.getByRole("searchbox", { name: "Buscar en el registro" });
const rcon = (page: Page) => page.getByRole("checkbox", { name: "Mostrar líneas de RCON" });
const newLines = (page: Page) => page.getByRole("button", { name: /líneas? nuevas?/ });
/** El número de la última línea de una ráfaga que se ve. */
const lastBurst = async (page: Page) => Number(/ráfaga (\d+)$/.exec((await lines(page).last().textContent()) ?? "")?.[1] ?? 0);
const kinds = (page: Page) => lines(page).evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.kind));
/** Dónde está una línea dentro de lo que se ve del registro. */
const placeOf = async (page: Page, line: Locator) => (await line.boundingBox())!.y - (await log(page).boundingBox())!.y;

/** Alguien que está jugando escribe varias veces en el chat. */
function say(server: SimulatedServer, count: number, text = (i: number) => `mensaje ${i}`) {
  for (let i = 1; i <= count; i++) server.chat("MateAmargo", text(i));
}

test.beforeEach(async ({ page, logIn }) => {
  await logIn();
  await page.goto("/servers/1/consola");
  await expect(lines(page).first()).toBeVisible();
});

test("muestra lo último del registro, y lo que llega aparece abajo de todo", async ({ page, server }) => {
  await expect(lines(page).last()).toBeInViewport();
  server.chat("Lunita22", "hola desde la consola");
  await expect(lines(page).last()).toContainText("<Lunita22> hola desde la consola");
  await expect(lines(page).last()).toBeInViewport();
});

test("si subiste a leer, no te baja sola y un botón dice cuántas líneas nuevas hay", async ({ page, server }) => {
  await log(page).evaluate((box) => box.scrollTo(0, 200));
  const reading = lines(page).nth(10);
  const place = await placeOf(page, reading);
  say(server, 3);
  await expect(newLines(page)).toHaveText("3 líneas nuevas ↓");
  server.join("Cactus_7");
  await expect(newLines(page)).toHaveText("4 líneas nuevas ↓");
  expect(await placeOf(page, reading)).toBe(place);
  await expect(lines(page).last()).not.toBeInViewport();

  await newLines(page).click();
  await expect(lines(page).last()).toBeInViewport();
  await expect(newLines(page)).toBeHidden();
  server.chat("Cactus_7", "ya llegué");
  await expect(lines(page).last()).toContainText("ya llegué");
  await expect(lines(page).last()).toBeInViewport();
  await expect(newLines(page)).toBeHidden();
});

test("al bajar a mano hasta lo último, vuelve a seguir lo que llega", async ({ page, server }) => {
  await log(page).evaluate((box) => box.scrollTo(0, 0));
  say(server, 1);
  await expect(newLines(page)).toHaveText("1 línea nueva ↓");
  await log(page).evaluate((box) => box.scrollTo(0, box.scrollHeight));
  await expect(newLines(page)).toBeHidden();
  say(server, 1, () => "sigo acá");
  await expect(lines(page).last()).toContainText("sigo acá");
  await expect(lines(page).last()).toBeInViewport();
});

test("si la ventana se achica mientras sigue lo último, sigue abajo", async ({ page, server }) => {
  await page.setViewportSize({ width: 1360, height: 600 });
  await expect(lines(page).last()).toBeInViewport();
  server.chat("Lunita22", "después de achicar");
  await expect(lines(page).last()).toContainText("después de achicar");
  await expect(lines(page).last()).toBeInViewport();
  await expect(newLines(page)).toBeHidden();
});

test("con el teclado, el botón de líneas nuevas deja el foco en el registro", async ({ page, server }) => {
  await log(page).evaluate((box) => box.scrollTo(0, 0));
  say(server, 2);
  await newLines(page).focus();
  await page.keyboard.press("Enter");
  await expect(lines(page).last()).toBeInViewport();
  await expect(log(page)).toBeFocused();
});

test("lo que se está leyendo no se mueve cuando se van líneas viejas por el límite", async ({ page, server }) => {
  say(server, 500);
  await expect(lines(page).last()).toContainText("mensaje 500");
  await expect(lines(page)).toHaveCount(500);
  const reading = lines(page).filter({ hasText: "<MateAmargo> mensaje 250" });
  await reading.evaluate((line) => line.scrollIntoView());
  await log(page).evaluate((box) => box.scrollBy(0, -50));
  const place = await placeOf(page, reading);
  say(server, 100, (i) => `otro ${i}`);
  await expect(newLines(page)).toHaveText("100 líneas nuevas ↓");
  await expect(lines(page).first()).toContainText("mensaje 101");
  expect(await placeOf(page, reading)).toBeCloseTo(place, 0);
});

test("si se va justo la línea que se estaba leyendo, queda arriba la siguiente que sigue", async ({ page, server }) => {
  say(server, 500);
  await expect(lines(page).last()).toContainText("mensaje 500");
  // Arriba de todo se ve "mensaje 3", en parte.
  const row = (await lines(page).first().boundingBox())!.height;
  await log(page).evaluate((box, top) => box.scrollTo(0, top), row * 3);
  say(server, 5, (i) => `otro ${i}`);
  await expect(newLines(page)).toHaveText("5 líneas nuevas ↓");
  await expect(lines(page).first()).toContainText("mensaje 6");
  // Sin esto, la vista habría saltado varias líneas para adelante.
  expect(await log(page).evaluate((box) => box.scrollTop)).toBe(0);
});

test("el filtro y la búsqueda se combinan, y se aplican también a lo que llega", async ({ page, server }) => {
  server.chat("Lunita22", "encontré un zafiro");
  await server.sendCommand("say el zafiro es mío");
  await expect(lines(page).last()).toContainText("[Server] el zafiro es mío");

  await filter(page, "Chat").click();
  await expect(filter(page, "Chat")).toHaveAttribute("aria-pressed", "true");
  await expect(filter(page, "Todo")).toHaveAttribute("aria-pressed", "false");
  expect(new Set(await kinds(page))).toEqual(new Set(["chat"]));

  await search(page).fill("ZAFIRO");
  await expect(lines(page)).toHaveText([/<Lunita22> encontré un zafiro$/]);
  // Cuando llega la última, la del medio ya llegó y quedó afuera.
  server.chat("MateAmargo", "otro zafiro");
  server.chat("MateAmargo", "nada que ver");
  server.chat("MateAmargo", "último zafiro");
  await expect(lines(page)).toHaveText([/encontré un zafiro$/, /<MateAmargo> otro zafiro$/, /<MateAmargo> último zafiro$/]);

  await filter(page, "Todo").click();
  await expect(lines(page)).toHaveText([/encontré un zafiro$/, /say el zafiro es mío$/, /\[Server\] el zafiro es mío$/, /otro zafiro$/, /último zafiro$/]);

  await search(page).fill("");
  await filter(page, "Entradas y salidas").click();
  server.join("Cactus_7");
  await expect(lines(page).last()).toContainText("Cactus_7 joined the game");
  expect(new Set(await kinds(page))).toEqual(new Set(["join", "leave"]));

  await filter(page, "Avisos").click();
  await expect(lines(page).first()).toBeVisible();
  expect(new Set(await kinds(page))).toEqual(new Set(["warning"]));
});

test("una búsqueda sin resultados lo dice, también si lo buscado está pero oculto", async ({ page }) => {
  const status = page.getByRole("status").filter({ hasText: /\S/ });
  await search(page).fill("xyzzy");
  await expect(lines(page)).toHaveCount(0);
  await expect(status).toHaveText("Ninguna línea cargada coincide con la búsqueda.");
  await search(page).fill("Rcon issued");
  await expect(status).toHaveText("Solo coinciden líneas de RCON, que se ven en Todo con el interruptor prendido.");
  await filter(page, "Chat").click();
  await search(page).fill("joined the game");
  await expect(status).toHaveText("Hay líneas que coinciden, pero este filtro las oculta.");
  await search(page).fill("");
  await expect(lines(page).first()).toBeVisible();
  await expect(status).toHaveCount(0);
});

test("las líneas de RCON vienen ocultas y se muestran con el interruptor", async ({ page }) => {
  expect(await kinds(page)).not.toContain("rcon");
  await rcon(page).check();
  await expect(lines(page).and(page.locator("[data-kind=rcon]"))).toHaveCount(100);
  await expect(lines(page).filter({ hasText: "Rcon issued server command: /list" }).last()).toBeVisible();
  await rcon(page).uncheck();
  await expect(lines(page).and(page.locator("[data-kind=rcon]"))).toHaveCount(0);
});

test("cada tipo de línea tiene su marca escrita, además del color", async ({ page, server }) => {
  await server.sendCommand("say hola");
  await server.kick("ElZorro");
  await rcon(page).check();
  await expect(lines(page).last()).toContainText("ElZorro left the game");
  const marks = await lines(page).evaluateAll((items) => items.map((item) => [(item as HTMLElement).dataset.kind, item.querySelector("[data-mark]")!.textContent]));
  expect(Object.fromEntries(marks)).toEqual({ chat: "chat", join: "entró", leave: "salió", warning: "aviso", command: "comando", rcon: "rcon", info: "info" });
});

test("un lector de pantalla no anuncia cada línea nueva", async ({ page, server }) => {
  server.chat("Lunita22", "esto no se anuncia");
  await expect(lines(page).last()).toContainText("esto no se anuncia");
  const announced = (element: Element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const role = node.getAttribute("role") ?? "";
      if (node.hasAttribute("aria-live") || ["log", "status", "alert", "marquee", "timer"].includes(role)) return true;
    }
    return false;
  };
  expect(await lines(page).last().evaluate(announced)).toBe(false);
  await log(page).evaluate((box) => box.scrollTo(0, 0));
  server.chat("Lunita22", "y esta tampoco");
  await expect(newLines(page)).toBeVisible();
  expect(await newLines(page).evaluate(announced)).toBe(false);
});

/** Lo que se manda en la ráfaga: a 100 por segundo son 10 segundos, y alcanza para pasar el límite. */
const BURST = 1000;

test("llegan 100 líneas por segundo y la pantalla sigue respondiendo, sin pasarse de 500", async ({ page, server }) => {
  test.setTimeout(60_000);
  // El navegador mide cada clic y cada tecla, desde que llegan hasta que se ve el resultado. Avisa solo de lo que pasa de 16 ms.
  await page.evaluate(() => {
    const record = window as unknown as { slowest: number };
    record.slowest = 0;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) record.slowest = Math.max(record.slowest, entry.duration);
    });
    // `durationThreshold` todavía no está en los tipos de TypeScript.
    observer.observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
  });
  let sent = 0;
  let burst: ReturnType<typeof setInterval> | undefined;
  const done = new Promise<void>((resolve) => {
    burst = setInterval(() => {
      for (let i = 0; i < 10; i++) server.chat("MateAmargo", `ráfaga ${++sent}`);
      if (sent < BURST) return;
      clearInterval(burst);
      resolve();
    }, 100);
  });
  try {
    await expect.poll(() => lastBurst(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(100);
    const before = await lastBurst(page);
    for (const name of ["Chat", "Todo"]) {
      await filter(page, name).click();
      await expect(filter(page, name)).toHaveAttribute("aria-pressed", "true");
    }
    await search(page).pressSequentially("ráfaga 1");
    await expect(lines(page).first()).toContainText("ráfaga 1");
    await search(page).clear();
    // Todo eso se hizo mientras seguían llegando.
    await expect.poll(() => lastBurst(page), { timeout: 20_000 }).toBeGreaterThan(before);
    expect(before).toBeLessThan(BURST);
    await done;
  } finally {
    clearInterval(burst);
  }
  await expect(lines(page).last()).toContainText(`ráfaga ${BURST}`, { timeout: 20_000 });
  await expect(lines(page).last()).toBeInViewport();
  await expect(lines(page)).toHaveCount(500);
  await rcon(page).check();
  await expect(lines(page)).toHaveCount(600);
  // Un cuadro dura 16 ms: un segundo es un margen enorme, aun en una máquina lenta.
  expect(await page.evaluate(() => (window as unknown as { slowest: number }).slowest)).toBeLessThan(1000);
});
