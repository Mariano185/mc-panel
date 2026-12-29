import { rmSync } from "node:fs";
import type { Page } from "@playwright/test";
import { PlayerFiles } from "../agent/player-files.ts";
import { RealServer } from "../agent/real-server.ts";
import { parseService } from "../agent/systemd.ts";
import { copySampleServer } from "../test/sample-server.ts";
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

const LATE_NUMBERS = "Los números de los que están conectados pueden venir atrasados: el server los guarda cada tanto.";
const IN_ORDER = ["MateAmargo", "Lunita22", "ElZorro", "Cactus_7", "PampaDev", "RompeTodo99"];

test.beforeEach(async ({ logIn }) => logIn());

test("están todos: primero los conectados, después los desconectados del más reciente al más viejo, y al final los baneados", async ({ page }, testInfo) => {
  await page.goto("/servers/1/jugadores");
  await expect(names(page)).toHaveText(IN_ORDER);
  await expect(row(page, "MateAmargo").getByRole("cell")).toHaveText(["Conectado hace 2 h 10 min", "62 h", "41"]);
  await expect(row(page, "Cactus_7").getByRole("cell")).toHaveText(["Desconectado hace 1 h", "27 h", "65"]);
  await expect(row(page, "RompeTodo99").getByRole("cell")).toHaveText(["Baneado hace 2 días", "1 h", "2"]);
  await expect(detail(page)).toContainText("Elegí a alguien de la lista para ver sus números.");
  await expect(page.getByText(LATE_NUMBERS)).toBeVisible();
  await page.goto("/servers/1/jugadores?jugador=Cactus_7");
  await expect(detail(page).getByRole("heading")).toHaveText("Cactus_7");
  await page.screenshot({ path: testInfo.outputPath("escritorio.png") });
});

test("se elige un jugador, se recarga y se vuelve atrás sin perder nada", async ({ page }) => {
  await page.goto("/servers/1/jugadores");
  await names(page).filter({ hasText: "Lunita22" }).click();
  await expect(page).toHaveURL("/servers/1/jugadores?jugador=Lunita22");
  await expect(detail(page).getByRole("heading")).toHaveText("Lunita22");
  await expect(detail(page)).toContainText("Conectado hace 48 min");
  await expect(names(page).filter({ hasText: "Lunita22" })).toHaveAttribute("aria-current", "true");

  await names(page).filter({ hasText: "Cactus_7" }).click();
  await order(page).selectOption({ label: "Nombre" });
  await filter(page, "Desconectados").click();
  await expect(page).toHaveURL("/servers/1/jugadores?jugador=Cactus_7&orden=nombre&filtro=desconectados");
  await expect(names(page)).toHaveText(["Cactus_7", "PampaDev"]);

  await page.reload();
  await expect(names(page)).toHaveText(["Cactus_7", "PampaDev"]);
  await expect(order(page)).toHaveValue("name");
  await expect(filter(page, "Desconectados")).toHaveAttribute("aria-pressed", "true");
  await expect(detail(page).getByRole("heading")).toHaveText("Cactus_7");
  await expect(names(page).filter({ hasText: "Cactus_7" })).toHaveAttribute("aria-current", "true");

  // Después de recargar, volver atrás arma la página de nuevo. Sin recargar, ver la prueba que sigue.
  await page.goBack();
  await expect(page).toHaveURL("/servers/1/jugadores?jugador=Lunita22");
  await expect(detail(page).getByRole("heading")).toHaveText("Lunita22");
  await expect(names(page)).toHaveText(IN_ORDER);
  await page.goBack();
  await expect(page).toHaveURL("/servers/1/jugadores");
  await expect(detail(page)).toContainText("Elegí a alguien de la lista para ver sus números.");
  await page.goForward();
  await expect(detail(page).getByRole("heading")).toHaveText("Lunita22");
});

test("se vuelve atrás y adelante entre los elegidos sin recargar la página, y el orden y el filtro no dejan pasos", async ({ page }) => {
  await page.goto("/servers/1/jugadores");
  // Hasta que la pantalla responde, los controles están deshabilitados: después, los clics ya no recargan.
  await expect(filter(page, "Todos")).toBeEnabled();
  await page.evaluate(() => Object.assign(window, { sinRecargar: true }));
  await names(page).filter({ hasText: "Lunita22" }).click();
  await names(page).filter({ hasText: "Cactus_7" }).click();
  await filter(page, "Desconectados").click();
  await order(page).selectOption({ label: "Nombre" });
  await expect(page).toHaveURL("/servers/1/jugadores?jugador=Cactus_7&orden=nombre&filtro=desconectados");

  await page.goBack();
  await expect(page).toHaveURL("/servers/1/jugadores?jugador=Lunita22");
  await expect(detail(page).getByRole("heading")).toHaveText("Lunita22");
  await expect(names(page)).toHaveText(IN_ORDER);
  await expect(filter(page, "Todos")).toHaveAttribute("aria-pressed", "true");
  await expect(order(page)).toHaveValue("status");
  await page.goBack();
  await expect(page).toHaveURL("/servers/1/jugadores");
  await expect(detail(page)).toContainText("Elegí a alguien de la lista para ver sus números.");
  await page.goForward();
  await page.goForward();
  await expect(page).toHaveURL("/servers/1/jugadores?jugador=Cactus_7&orden=nombre&filtro=desconectados");
  await expect(detail(page).getByRole("heading")).toHaveText("Cactus_7");
  await expect(names(page)).toHaveText(["Cactus_7", "PampaDev"]);
  await expect(filter(page, "Desconectados")).toHaveAttribute("aria-pressed", "true");
  await expect(order(page)).toHaveValue("name");
  expect(await page.evaluate(() => "sinRecargar" in window)).toBe(true);
});

test("la lista sigue a los que entran y salen, sin perder el orden ni la selección", async ({ page, server }) => {
  await page.goto("/servers/1/jugadores?jugador=ElZorro");
  await expect(names(page)).toHaveText(IN_ORDER);
  // Entra el que se fue hace más: pasa al final de los conectados.
  server.join("PampaDev");
  await expect(names(page)).toHaveText(["MateAmargo", "Lunita22", "ElZorro", "PampaDev", "Cactus_7", "RompeTodo99"]);
  await expect(row(page, "PampaDev").getByRole("cell").first()).toHaveText(/^Conectado hace \d+ s$/);
  // Sale uno: queda primero entre los desconectados.
  await server.kick("Lunita22");
  await expect(names(page)).toHaveText(["MateAmargo", "ElZorro", "PampaDev", "Lunita22", "Cactus_7", "RompeTodo99"]);

  await order(page).selectOption({ label: "Muertes" });
  await expect(names(page)).toHaveText(["Cactus_7", "MateAmargo", "ElZorro", "Lunita22", "PampaDev", "RompeTodo99"]);
  await server.kick("ElZorro");
  await expect(detail(page)).toContainText(/Desconectado hace \d+ s/);
  await expect(names(page)).toHaveText(["Cactus_7", "MateAmargo", "ElZorro", "Lunita22", "PampaDev", "RompeTodo99"]);
  await expect(detail(page).getByRole("heading")).toHaveText("ElZorro");
  await expect(page).toHaveURL("/servers/1/jugadores?jugador=ElZorro&orden=muertes");
});

test("el filtro y la búsqueda se combinan, y si no queda nadie lo dice", async ({ page, server }) => {
  await page.goto("/servers/1/jugadores");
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
  await page.goto("/servers/1/jugadores?jugador=Nadie&orden=cualquiera");
  await expect(names(page)).toHaveText(IN_ORDER);
  await expect(detail(page).getByRole("heading")).toHaveText("Nadie");
  await expect(detail(page)).toContainText("No hay ningún jugador con ese nombre.");
});

test("en el detalle están sus números", async ({ page }) => {
  await page.goto("/servers/1/jugadores?jugador=MateAmargo");
  await expect(detail(page).getByRole("heading")).toHaveText("MateAmargo");
  await expect(detail(page)).toContainText("Conectado hace 2 h 10 min");
  await expect(detail(page).getByRole("term")).toHaveText(["Tiempo jugado", "Muertes", "Distancia recorrida", "Criaturas matadas"]);
  await expect(detail(page).getByRole("definition")).toHaveText(["62 h", "41", "184 km", "1.312"]);
});

test("el muñequito saluda si está conectado, duerme si no está y tiene una reja si lo banearon, y con movimiento reducido queda quieto", async ({ page, server }, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/servers/1/jugadores?jugador=Lunita22");
  const landscape = detail(page).locator(".player-landscape");
  const looks = new Set<string>();
  for (const [pose, change] of [
    ["greet", async () => {}],
    ["sleep", () => server.kick("Lunita22")],
    ["idle", () => server.ban("Lunita22", { withIp: false })],
  ] as const) {
    await change();
    await expect(landscape.locator("[data-pose]")).toHaveAttribute("data-pose", pose);
    await expect(landscape.locator(".bars")).toHaveCount(pose === "idle" ? 1 : 0);
    await expect(landscape.locator(".snore")).toHaveCount(pose === "sleep" ? 2 : 0);
    const before = await landscape.screenshot({ path: testInfo.outputPath(`${pose}.png`) });
    await page.waitForTimeout(700);
    expect((await landscape.screenshot()).equals(before)).toBe(true);
    looks.add(before.toString("base64"));
  }
  expect(looks.size).toBe(3);
});

test("con movimiento, el muñequito saluda y los que duermen roncan", async ({ page }) => {
  const animations = () =>
    page.evaluate(() => document.getAnimations().map((animation) => (animation as CSSAnimation).animationName).filter((name) => ["greet", "snore"].includes(name)));
  await page.goto("/servers/1/jugadores?jugador=MateAmargo");
  await expect.poll(animations).toEqual(["greet"]);
  await page.goto("/servers/1/jugadores?jugador=PampaDev");
  await expect.poll(animations).toEqual(["snore", "snore"]);
});

test('desde el Inicio, "Ver" abre el detalle de ese jugador', async ({ page }) => {
  await page.goto("/servers/1");
  await page.getByRole("region", { name: "Jugando ahora" }).getByRole("link", { name: "Ver a Lunita22" }).click();
  await expect(page).toHaveURL("/servers/1/jugadores?jugador=Lunita22");
  await expect(detail(page).getByRole("heading")).toHaveText("Lunita22");
});

test("en el celular la tabla se lee entera, sin correrla de costado", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/servers/1/jugadores?jugador=Cactus_7");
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

test("con un server de verdad se ven todos los que jugaron, con sus números, los bans y la lista blanca, sin poder cambiar nada", async ({ page, panel }, testInfo) => {
  const now = Math.floor(Date.now() / 1000) * 1000;
  const [MIN, HOUR] = [60_000, 3_600_000];
  const { dir, saveStats, write } = copySampleServer({
    MateAmargo: now - HOUR, Lunita22: now - 2 * HOUR, Cactus_7: now - 24 * HOUR, RompeTodo99: now - 72 * HOUR, ElZorroDeAntes: now - 900 * HOUR, ElZorro: now - 120 * HOUR, PampaDev: now - 200 * HOUR,
  });
  const clock = new Date(now - MIN).toTimeString().slice(0, 8);
  const lines = [`[${clock}] [Server thread/INFO]: MateAmargo[/203.0.113.7:50312] logged in with entity id 9 at (0, 0, 0)`, `[${clock}] [Server thread/INFO]: MateAmargo joined the game`];
  const server = new RealServer({
    service: async () => parseService(systemctlShow("prendido", { activeAt: now - HOUR })),
    askGame: async () => ({ version: "Paper 26.4", playersOnline: 1, maxPlayers: 20, names: [] }),
    log: { read: async () => ({ lines: lines.splice(0), writtenAt: now }) },
    playerFiles: new PlayerFiles(dir),
  });
  await server.look();
  await server.readLog();
  await server.readPlayers();
  await panel.stopAgent();
  await panel.startAgent(server);

  await page.goto("/servers/1/jugadores?jugador=MateAmargo");
  await expect(names(page)).toHaveText(["MateAmargo", "Lunita22", "Cactus_7", "ElZorro", "PampaDev", "RompeTodo99"]);
  await expect(row(page, "MateAmargo").getByRole("cell")).toHaveText([/^Conectado hace 1 min$/, "62 h 6 min", "41"]);
  await expect(row(page, "Lunita22").getByRole("cell")).toHaveText([/^Desconectado hace 2 h$/, "40 h 59 min", "0"]);
  await expect(row(page, "RompeTodo99").getByRole("cell")).toHaveText([/^Baneado hace /, "1 h", "2"]);
  await expect(detail(page).getByRole("definition")).toHaveText(["62 h 6 min", "41", "184 km", "1.312"]);
  await expect(page.getByText(LATE_NUMBERS)).toBeVisible();
  const whitelist = page.getByRole("region", { name: "Lista blanca" });
  await expect(whitelist).toContainText("Prendida: solo pueden entrar los que figuran en ella.");
  await expect(whitelist.getByRole("listitem")).toHaveText(["MateAmargo", "Lunita22"]);
  // Se ve, pero no se cambia.
  for (const button of ["Echar", "Banear", "Sacar el ban", "Agregar", "Apagar la lista blanca"]) await expect(page.getByRole("button", { name: button })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("verdadero.png"), fullPage: true });

  // Lo que cambia en los archivos se ve sin recargar.
  saveStats("MateAmargo", { "minecraft:play_time": 4_543_200, "minecraft:deaths": 42 });
  write("banned-players.json", []);
  write("whitelist.json", []);
  await server.readPlayers();
  await expect(detail(page).getByRole("definition")).toHaveText(["63 h 6 min", "42", "0 m", "0"]);
  await expect(row(page, "RompeTodo99").getByRole("cell").first()).toHaveText(/^Desconectado hace 3 días$/);
  await expect(whitelist).toContainText("La lista está vacía: no puede entrar nadie.");
  // El nombre está liberado, pero su IP sigue baneada.
  await names(page).filter({ hasText: "RompeTodo99" }).click();
  await expect(detail(page)).toContainText("Su IP sigue baneada: no puede entrar.");
  expect(await page.content()).not.toMatch(/203\.0\.113|198\.51\.100/);
  rmSync(dir, { recursive: true, force: true });
});

test("si hay conectados que no se sabe quiénes son, lo dice en vez de darlos por desconectados", async ({ page, panel }, testInfo) => {
  const start = Math.floor(Date.now() / 1000) * 1000;
  const { dir } = copySampleServer({ MateAmargo: start - 60_000, Lunita22: start - 60_000 });
  const clock = { ahead: 0 };
  const game = { version: "Paper 26.4", playersOnline: 2, maxPlayers: 20, names: ["MateAmargo"] };
  const server = new RealServer({
    service: async () => parseService(systemctlShow("prendido", { activeAt: start - 3_600_000 })),
    askGame: async () => game,
    playerFiles: new PlayerFiles(dir),
    now: () => Date.now() + clock.ahead,
  });
  const lookAfter = async (elapsed: number) => {
    clock.ahead += elapsed;
    await server.look();
  };
  await server.look();
  await server.readPlayers();
  await panel.stopAgent();
  await panel.startAgent(server);
  await page.goto("/servers/1/jugadores");
  const warning = page.getByText("Hay 1 conectado que no se sabe quién es: en la lista puede figurar como desconectado.");
  // El registro empezó con gente jugando: el juego nombra a uno solo de los dos.
  await expect(row(page, "MateAmargo").getByRole("cell").first()).toHaveText(/^Conectado hace/);
  await expect(row(page, "Lunita22").getByRole("cell").first()).toHaveText(/^Desconectado hace/);
  await expect(warning).toHaveCount(0);
  await lookAfter(12_000);
  await expect(warning).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("sin-nombre.png") });
  game.names = ["MateAmargo", "Lunita22"];
  await lookAfter(2_000);
  await expect(row(page, "Lunita22").getByRole("cell").first()).toHaveText(/^Conectado hace/);
  await expect(warning).toHaveCount(0);
  rmSync(dir, { recursive: true, force: true });
});

test("con un server de verdad que todavía no conoce a nadie, lo dice", async ({ page, panel }) => {
  const server = new RealServer({
    service: async () => parseService(systemctlShow("prendido", { activeAt: Math.floor(Date.now() / 1000) * 1000 - 3_600_000 })),
    askGame: async () => ({ version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] }),
  });
  await server.look();
  await panel.stopAgent();
  await panel.startAgent(server);
  await page.goto("/servers/1/jugadores?filtro=baneados");
  await expect(names(page)).toHaveCount(0);
  await expect(empty(page)).toHaveText("Todavía no hay jugadores para mostrar.");
});
