import type { Page } from "@playwright/test";
import { RealServer } from "../agent/real-server.ts";
import { systemctlShow } from "../test/systemctl.ts";
import { expect, test } from "./fixtures.ts";

const table = (page: Page) => page.getByRole("table", { name: "Jugadores" });
/** Cada jugador de la tabla es un enlace con su nombre, en el orden en que se ve. */
const names = (page: Page) => table(page).getByRole("link");
const row = (page: Page, name: string) => table(page).getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
const detail = (page: Page) => page.getByRole("complementary", { name: "Detalle del jugador" });
const filter = (page: Page, name: string) => page.getByRole("group", { name: "Mostrar" }).getByRole("button", { name, exact: true });
const order = (page: Page) => page.getByRole("combobox", { name: "Ordenar por" });
const search = (page: Page) => page.getByRole("searchbox", { name: "Buscar jugador" });
/** Por qué no se ve a nadie. Los avisos de arriba de la pantalla también son "status", pero no hablan de jugadores. */
const empty = (page: Page) => page.getByRole("status").filter({ hasText: "jugador" });

/** Abre una dirección y espera a que la pantalla responda: llega armada desde el panel, y hasta que React se engancha un clic no hace nada. */
async function open(page: Page, url: string) {
  await page.goto(url);
  await hydrated(page);
}
const hydrated = (page: Page) => expect(page.locator("astro-island[ssr]")).toHaveCount(0);

const NOT_READ_YET = "Del server verdadero todavía no se leen las estadísticas ni los bans: los números quedan en cero y nadie figura como baneado.";
const IN_ORDER = ["MateAmargo", "Lunita22", "ElZorro", "Cactus_7", "PampaDev", "RompeTodo99"];

test.beforeEach(async ({ logIn }) => logIn());

test("están todos: primero los conectados, después los desconectados del más reciente al más viejo, y al final los baneados", async ({ page }, testInfo) => {
  await open(page, "/jugadores");
  await expect(names(page)).toHaveText(IN_ORDER);
  await expect(row(page, "MateAmargo").getByRole("cell")).toHaveText(["Conectado hace 2 h 10 min", "62 h", "41"]);
  await expect(row(page, "Cactus_7").getByRole("cell")).toHaveText(["Desconectado hace 1 h", "27 h", "65"]);
  await expect(row(page, "RompeTodo99").getByRole("cell")).toHaveText(["Baneado hace 2 días", "1 h", "2"]);
  await expect(detail(page)).toContainText("Elegí a alguien de la lista para ver sus números.");
  await expect(page.getByText(NOT_READ_YET)).toHaveCount(0);
  await open(page, "/jugadores?jugador=Cactus_7");
  await expect(detail(page).getByRole("heading")).toHaveText("Cactus_7");
  await page.screenshot({ path: testInfo.outputPath("escritorio.png") });
});

test("se elige un jugador, se recarga y se vuelve atrás sin perder nada", async ({ page }) => {
  await open(page, "/jugadores");
  await names(page).filter({ hasText: "Lunita22" }).click();
  await expect(page).toHaveURL("/jugadores?jugador=Lunita22");
  await expect(detail(page).getByRole("heading")).toHaveText("Lunita22");
  await expect(detail(page)).toContainText("Conectado hace 48 min");
  await expect(names(page).filter({ hasText: "Lunita22" })).toHaveAttribute("aria-current", "true");

  await names(page).filter({ hasText: "Cactus_7" }).click();
  await order(page).selectOption({ label: "Nombre" });
  await filter(page, "Desconectados").click();
  await expect(page).toHaveURL("/jugadores?jugador=Cactus_7&orden=nombre&filtro=desconectados");
  await expect(names(page)).toHaveText(["Cactus_7", "PampaDev"]);

  await page.reload();
  await hydrated(page);
  await expect(names(page)).toHaveText(["Cactus_7", "PampaDev"]);
  await expect(order(page)).toHaveValue("name");
  await expect(filter(page, "Desconectados")).toHaveAttribute("aria-pressed", "true");
  await expect(detail(page).getByRole("heading")).toHaveText("Cactus_7");
  await expect(names(page).filter({ hasText: "Cactus_7" })).toHaveAttribute("aria-current", "true");

  // El orden y el filtro no dejan pasos para volver: solo los jugadores elegidos.
  await page.goBack();
  await expect(page).toHaveURL("/jugadores?jugador=Lunita22");
  await expect(detail(page).getByRole("heading")).toHaveText("Lunita22");
  await expect(names(page)).toHaveText(IN_ORDER);
  await page.goBack();
  await expect(page).toHaveURL("/jugadores");
  await expect(detail(page)).toContainText("Elegí a alguien de la lista para ver sus números.");
  await page.goForward();
  await expect(detail(page).getByRole("heading")).toHaveText("Lunita22");
});

test("la lista sigue a los que entran y salen, sin perder el orden ni la selección", async ({ page, server }) => {
  await open(page, "/jugadores?jugador=ElZorro");
  await expect(names(page)).toHaveText(IN_ORDER);
  server.join("Cactus_7");
  await expect(names(page)).toHaveText(["MateAmargo", "Lunita22", "ElZorro", "Cactus_7", "PampaDev", "RompeTodo99"]);
  await expect(row(page, "Cactus_7").getByRole("cell").first()).toHaveText(/^Conectado hace \d+ s$/);
  await server.kick("Lunita22");
  await expect(names(page)).toHaveText(["MateAmargo", "ElZorro", "Cactus_7", "Lunita22", "PampaDev", "RompeTodo99"]);

  await order(page).selectOption({ label: "Muertes" });
  await expect(names(page)).toHaveText(["Cactus_7", "MateAmargo", "ElZorro", "Lunita22", "PampaDev", "RompeTodo99"]);
  await server.kick("ElZorro");
  await expect(detail(page)).toContainText(/Desconectado hace \d+ s/);
  await expect(names(page)).toHaveText(["Cactus_7", "MateAmargo", "ElZorro", "Lunita22", "PampaDev", "RompeTodo99"]);
  await expect(detail(page).getByRole("heading")).toHaveText("ElZorro");
  await expect(page).toHaveURL("/jugadores?jugador=ElZorro&orden=muertes");
});

test("el filtro y la búsqueda se combinan, y si no queda nadie lo dice", async ({ page, server }) => {
  await open(page, "/jugadores");
  await filter(page, "Conectados").click();
  await expect(filter(page, "Conectados")).toHaveAttribute("aria-pressed", "true");
  await expect(names(page)).toHaveText(["MateAmargo", "Lunita22", "ElZorro"]);
  await search(page).fill("ZORRO");
  await expect(names(page)).toHaveText(["ElZorro"]);
  await search(page).fill("pampa");
  await expect(names(page)).toHaveCount(0);
  await expect(empty(page)).toHaveText("Hay jugadores que coinciden, pero este filtro los oculta.");
  await search(page).fill("nadie");
  await expect(empty(page)).toHaveText("Ningún jugador coincide con la búsqueda.");

  await search(page).fill("");
  await filter(page, "Baneados").click();
  await expect(names(page)).toHaveText(["RompeTodo99"]);
  await expect(empty(page)).toHaveCount(0);
  await server.unban("RompeTodo99");
  await expect(names(page)).toHaveCount(0);
  await expect(empty(page)).toHaveText("No hay jugadores baneados.");
});

test("un nombre que no está en la lista no rompe la pantalla", async ({ page }) => {
  await open(page, "/jugadores?jugador=Nadie&orden=cualquiera");
  await expect(names(page)).toHaveText(IN_ORDER);
  await expect(detail(page).getByRole("heading")).toHaveText("Nadie");
  await expect(detail(page)).toContainText("No hay ningún jugador con ese nombre.");
});

test("en el detalle están sus números", async ({ page }) => {
  await open(page, "/jugadores?jugador=MateAmargo");
  await expect(detail(page).getByRole("heading")).toHaveText("MateAmargo");
  await expect(detail(page)).toContainText("Conectado hace 2 h 10 min");
  await expect(detail(page).getByRole("term")).toHaveText(["Tiempo jugado", "Muertes", "Distancia recorrida", "Criaturas matadas"]);
  await expect(detail(page).getByRole("definition")).toHaveText(["62 h", "41", "184 km", "1.312"]);
});

test("el muñequito saluda si está conectado, duerme si no está y tiene una reja si lo banearon, y con movimiento reducido queda quieto", async ({ page, server }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/jugadores?jugador=Lunita22");
  const scene = detail(page).locator(".player-scene");
  const looks = new Set<string>();
  for (const [pose, change] of [
    ["wave", async () => {}],
    ["sleep", () => server.kick("Lunita22")],
    ["idle", () => server.ban("Lunita22", { withIp: false })],
  ] as const) {
    await change();
    await expect(scene.locator("[data-pose]")).toHaveAttribute("data-pose", pose);
    await expect(scene.locator(".bars")).toHaveCount(pose === "idle" ? 1 : 0);
    await expect(scene.locator(".snore")).toHaveCount(pose === "sleep" ? 2 : 0);
    const before = await scene.screenshot({ path: testInfo.outputPath(`${pose}.png`) });
    await page.waitForTimeout(700);
    expect((await scene.screenshot()).equals(before)).toBe(true);
    looks.add(before.toString("base64"));
  }
  expect(looks.size).toBe(3);
});

test("con movimiento, el muñequito saluda y los que duermen roncan", async ({ page }) => {
  const animations = () =>
    page.evaluate(() => document.getAnimations().map((animation) => (animation as CSSAnimation).animationName).filter((name) => ["greet", "snore"].includes(name)));
  await open(page, "/jugadores?jugador=MateAmargo");
  await expect.poll(animations).toEqual(["greet"]);
  await open(page, "/jugadores?jugador=PampaDev");
  await expect.poll(animations).toEqual(["snore", "snore"]);
});

test('desde el Inicio, "Ver" abre el detalle de ese jugador', async ({ page }) => {
  await open(page, "/");
  await page.getByRole("region", { name: "Jugando ahora" }).getByRole("link", { name: "Ver a Lunita22" }).click();
  await expect(page).toHaveURL("/jugadores?jugador=Lunita22");
  await expect(detail(page).getByRole("heading")).toHaveText("Lunita22");
});

test("en el celular la tabla se lee entera, sin correrla de costado", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, "/jugadores?jugador=Cactus_7");
  await expect(names(page)).toHaveText(IN_ORDER);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  for (const name of IN_ORDER) {
    for (const part of await row(page, name).locator("th, td").filter({ visible: true }).all()) {
      const box = (await part.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
    }
  }
  // El estado no entra en su columna: va abajo del nombre.
  await expect(row(page, "Cactus_7").getByRole("rowheader")).toHaveText(/^Cactus_7\s+Desconectado\s+hace 1 h$/, { useInnerText: true });
  // Al entrar con alguien elegido, el detalle queda a la vista aunque esté abajo de la tabla.
  await expect(detail(page).getByRole("heading")).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("celular.png"), fullPage: true });
});

test("con un server de verdad, sin estadísticas todavía, se ven ceros", async ({ page, panel }) => {
  const now = Math.floor(Date.now() / 1000) * 1000;
  const clock = new Date(now - 60_000).toTimeString().slice(0, 8);
  const lines = [`[${clock}] [Server thread/INFO]: Invitado_1 joined the game`];
  const server = new RealServer({
    showService: async () => systemctlShow("prendido", { activeAt: now - 3_600_000 }),
    askGame: async () => ({ version: "Paper 26.4", playersOnline: 1, maxPlayers: 20 }),
    log: { read: async () => ({ lines: lines.splice(0), writtenAt: now }) },
  });
  await server.look();
  await server.readLog();
  await server.readLog();
  await panel.stopAgent();
  await panel.startAgent(server);
  await open(page, "/jugadores?jugador=Invitado_1");
  await expect(row(page, "Invitado_1").getByRole("cell")).toHaveText([/^Conectado hace 1 min$/, "0 min", "0"]);
  await expect(detail(page).getByRole("definition")).toHaveText(["0 min", "0", "0 m", "0"]);
  await expect(detail(page).locator("[data-pose]")).toHaveAttribute("data-pose", "wave");
  // Que los ceros no parezcan datos.
  await expect(page.getByText(NOT_READ_YET)).toBeVisible();
});

test("con un server de verdad que todavía no conoce a nadie, lo dice", async ({ page, panel }) => {
  const server = new RealServer({
    showService: async () => systemctlShow("prendido", { activeAt: Math.floor(Date.now() / 1000) * 1000 - 3_600_000 }),
    askGame: async () => ({ version: "Paper 26.4", playersOnline: 0, maxPlayers: 20 }),
  });
  await server.look();
  await panel.stopAgent();
  await panel.startAgent(server);
  await open(page, "/jugadores?filtro=baneados");
  await expect(names(page)).toHaveCount(0);
  await expect(empty(page)).toHaveText("Todavía no hay jugadores para mostrar.");
});
