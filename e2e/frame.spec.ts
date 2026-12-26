import type { Page } from "@playwright/test";
import { DEMO_KEY } from "../src/lib/demo.ts";
import { codeAt, stepAt } from "../src/lib/totp.ts";
import { expect, test } from "./fixtures.ts";

/** Lo que tiene el foco, y si el borde que lo marca se ve. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(element);
    const reach = parseFloat(outlineWidth) + parseFloat(outlineOffset);
    const box = element.getBoundingClientRect();
    let clipped = false;
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const limit = parent.getBoundingClientRect();
      const inside = box.left - reach >= limit.left && box.right + reach <= limit.right && box.top - reach >= limit.top && box.bottom + reach <= limit.bottom;
      if (getComputedStyle(parent).overflow !== "visible" && !inside) clipped = true;
    }
    return { name: element.innerText || element.getAttribute("name"), visible: outlineStyle === "solid" && parseFloat(outlineWidth) >= 2 && !clipped };
  });

test("se entra, se recorre y se sale solo con el teclado", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Entrar al panel");
  expect(await focused(page)).toEqual({ name: "name", visible: true });
  await page.keyboard.type("MateAmargo");
  await page.keyboard.press("Tab");
  expect(await focused(page)).toEqual({ name: "password", visible: true });
  await page.keyboard.type("demo");
  for (const name of ["Mostrar", "Entrar"]) {
    await page.keyboard.press("Tab");
    expect(await focused(page)).toEqual({ name, visible: true });
  }
  await page.keyboard.press("Enter");
  await expect(page).toHaveTitle("Falta el código");
  expect(await focused(page)).toEqual({ name: "code", visible: true });
  await page.keyboard.type(codeAt(DEMO_KEY, stepAt(Date.now())));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Mis servers" })).toBeVisible();
  for (const name of ["Mis servers", "Cuentas", "Mi cuenta", "Salir", "El server de MateAmargo"]) {
    await page.keyboard.press("Tab");
    expect(await focused(page)).toEqual({ name: expect.stringContaining(name), visible: true });
  }
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Prendido" })).toBeVisible();

  for (const name of ["Mis servers", "Inicio", "Tramposos", "Bitácora", "Consola", "Jugadores", "Gráficos", "Miembros", "Cuentas", "Mi cuenta", "Salir"]) {
    await page.keyboard.press("Tab");
    expect(await focused(page)).toEqual({ name, visible: true });
  }
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/login");
});

test("el menú solo tiene pantallas que existen y marca la actual", async ({ page, logIn }) => {
  await logIn();
  const links = page.getByRole("navigation", { name: "Secciones" }).getByRole("link");
  for (const [path, current] of [["/servers/1", "Inicio"], ["/servers/1/tramposos", "Tramposos"], ["/servers/1/bitacora", "Bitácora"], ["/servers/1/consola", "Consola"], ["/servers/1/jugadores?jugador=ElZorro", "Jugadores"], ["/servers/1/graficos?periodo=7d", "Gráficos"]] as const) {
    await page.goto(path);
    await expect(links).toHaveText(["Mis servers", "Inicio", "Tramposos", "Bitácora", "Consola", "Jugadores", "Gráficos", "Miembros", "Cuentas", "Mi cuenta"]);
    await expect(page.getByRole("link", { name: current })).toHaveAttribute("aria-current", "page");
    await expect(links.and(page.locator("[aria-current]"))).toHaveCount(1);
  }
});

test("avisa que es el modo demo", async ({ page, logIn }) => {
  await logIn();
  await page.goto("/servers/1");
  await expect(page.getByText("Modo demo: los datos son inventados.")).toBeVisible();
});

test("el botón se hunde al apretarlo", async ({ page }) => {
  await page.goto("/login");
  const button = page.getByRole("button", { name: "Entrar" });
  const before = (await button.boundingBox())!;
  await page.mouse.move(before.x + 20, before.y + 20);
  await page.mouse.down();
  await expect.poll(async () => (await button.boundingBox())!.y).toBe(before.y + 3);
});

test("las tipografías salen del panel y no se pide nada afuera", async ({ page, panel, logIn }) => {
  const origins = new Set<string>();
  page.on("request", (request) => void origins.add(new URL(request.url()).origin));
  await page.goto("/login");
  await logIn();
  await page.goto("/servers/1");
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family.replaceAll('"', ""));
  });
  expect(loaded).toEqual(expect.arrayContaining(["Figtree Variable", "Pixelify Sans"]));
  expect([...origins]).toEqual([panel.url]);
});

for (const width of [360, 768, 1360]) {
  test(`no hay desplazamiento horizontal a ${width} px`, async ({ page, logIn }) => {
    await page.setViewportSize({ width, height: 800 });
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.goto("/login");
    expect(await overflow()).toBe(0);
    await logIn();
    for (const path of ["/", "/no-existe", "/cuentas?invitar", "/cuenta", "/servers/1"]) {
      await page.goto(path);
      expect(await overflow(), path).toBe(0);
    }

    const menu = (await page.getByRole("navigation").boundingBox())!;
    const main = (await page.getByRole("main").boundingBox())!;
    if (width === 360) expect(main.y).toBeGreaterThanOrEqual(menu.y + menu.height);
    else expect(main.x).toBeGreaterThanOrEqual(menu.x + menu.width);

    await page.goto("/servers/1/consola");
    await expect(page.getByRole("region", { name: "Líneas del registro" }).getByRole("listitem").first()).toBeVisible();
    expect(await overflow()).toBe(0);

    await page.goto("/servers/1/jugadores?jugador=MateAmargo");
    await expect(page.getByRole("complementary", { name: "Detalle del jugador" }).getByRole("heading")).toBeVisible();
    expect(await overflow()).toBe(0);

    await page.goto("/servers/1/graficos");
    const toggle = page.getByRole("button", { name: "Ver como tabla" });
    await expect(toggle).toBeEnabled();
    expect(await overflow()).toBe(0);
    // La tabla no entra en un celular: se corre sola, sin correr la página.
    await toggle.click();
    await expect(page.getByRole("table", { name: "Historial de uso" })).toBeVisible();
    expect(await overflow()).toBe(0);
  });
}
