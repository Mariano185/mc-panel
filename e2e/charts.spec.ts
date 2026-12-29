import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { History } from "../agent/history.ts";
import { type HistoryRange, type Measure, MEASURES, type MetricsSample, type UsageHistory } from "../agent/minecraft-server.ts";
import { RealServer } from "../agent/real-server.ts";
import { parseService } from "../agent/systemd.ts";
import { SimulatedServer } from "../agent/simulated-server.ts";
import { hasHoles, historyMoments, MEASURE_INFO, type Moment } from "../src/lib/usage-history.ts";
import { stopServer, wait } from "../test/panel.ts";
import { systemctlShow } from "../test/systemctl.ts";
import { expect, test as base } from "./fixtures.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** La hora de los servers de estas pruebas: no depende de la de la máquina. En el navegador son las 21:03. */
const NOW = Date.UTC(2026, 0, 31, 12, 3, 20);
const ZONE = "Asia/Tokyo";

const test = base.extend({ server: async ({}, use) => use(new SimulatedServer({ seed: 1, now: NOW })) });
test.use({ timezoneId: ZONE });
test.beforeEach(async ({ logIn }) => logIn());

const TITLES = ["TPS, la velocidad del juego", "Memoria", "Procesador", "Jugadores"];
const cards = (page: Page) => TITLES.map((name) => page.getByRole("main").getByRole("region", { name, exact: true }));
const sliders = (page: Page) => page.getByRole("slider");
const readings = (page: Page) => page.locator("[data-reading]");
const period = (page: Page, name: string) => page.getByRole("group", { name: "Período" }).getByRole("button", { name });
const table = (page: Page) => page.getByRole("table", { name: "Historial de uso" });
const show = (measure: Measure, value: number) => MEASURE_INFO[measure].format(value);
const cellsOf = (row: Locator) => row.getByRole("rowheader").or(row.getByRole("cell")).allInnerTexts();

const clock = (at: number) => new Date(at).toLocaleTimeString("es-AR", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const day = (at: number) => new Date(at).toLocaleDateString("es-AR", { timeZone: ZONE, day: "numeric", month: "numeric" });

/** Lo que tiene que decir cada gráfico en un momento. */
const valuesAt = ({ point }: Moment) => MEASURES.map((measure) => (point && point[measure] !== null ? show(measure, point[measure]) : "Sin datos"));

/**
 * Los cuatro gráficos señalan ese momento: dicen su hora y sus valores, y la marca está en el mismo lugar. Con el
 * historial se revisa también que sea el lugar de esa hora: el medio del momento, o donde empieza si es un hueco.
 */
async function expectPointed(page: Page, moment: Moment, history?: UsageHistory) {
  const values = valuesAt(moment);
  for (const [i, reading] of (await readings(page).all()).entries()) {
    await expect(reading.locator("strong")).toHaveText(values[i]!);
    await expect(reading).toContainText(clock(moment.from));
    await expect(reading).not.toContainText("Último dato");
  }
  await expect(page.locator("[data-pointed]")).toHaveCount(4);
  await expect(page.locator("[data-dot]")).toHaveCount(values.filter((value) => value !== "Sin datos").length);
  const places = await page.locator("[data-pointed]").evaluateAll((marks) => marks.map((mark) => {
    const chart = mark.parentElement!.getBoundingClientRect();
    return { left: mark.getBoundingClientRect().left - chart.left, width: chart.width };
  }));
  expect(new Set(places.map(({ left }) => Math.round(left * 10) / 10)).size).toBe(1);
  if (!history) return;
  const at = moment.point ? middle(moment) : moment.from;
  for (const { left, width } of places) expect(Math.abs(left - ((at - history.from) / (history.to - history.from)) * width)).toBeLessThan(1);
}

/** Pasa el mouse por un gráfico, a la altura de una hora del período. Va de a píxeles enteros, como uno de verdad. */
async function pointAt(page: Page, chart: number, { from, to }: UsageHistory, at: number, options?: { steps: number }) {
  const box = (await sliders(page).nth(chart).boundingBox())!;
  await page.mouse.move(Math.round(box.x + ((at - from) / (to - from)) * box.width), Math.round(box.y + 60), options);
}

const middle = ({ from, to }: Moment) => (from + to) / 2;

/** Lo que se dibuja de cada rato con datos: una línea, o un punto si es muy corto. */
const drawn = (chart: Locator) => chart.locator("[data-line], [data-loose]");

/** Qué está más arriba en un punto de un gráfico: la línea, un punto suelto o un hueco. */
const topmost = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => document.elementsFromPoint(x!, y!).map((element) => ["line", "loose", "gap"].find((mark) => element.matches(`[data-${mark}]`))).find(Boolean), [x, y]);

async function open(page: Page, address = "/servers/1/graficos") {
  await page.goto(address);
  await expect(period(page, "24 horas")).toBeEnabled();
}

test("debajo de cada título están el promedio y el peor momento del período, con la hora local", async ({ page, server }, testInfo) => {
  for (const [range, name] of [["24h", "24 horas"], ["7d", "7 días"], ["30d", "30 días"]] as const) {
    await open(page, `/servers/1/graficos?periodo=${range}`);
    await expect(period(page, name)).toHaveAttribute("aria-pressed", "true");
    const { summary, to } = await server.metricsHistory(range);
    for (const [i, measure] of MEASURES.entries()) {
      const { average, worst } = summary[measure]!;
      const card = cards(page)[i]!;
      await expect(card).toContainText(`Promedio ${show(measure, average)}. ${measure === "players" ? "Momento con más gente" : "Peor momento"}: ${show(measure, worst.value)}`);
      await expect(card.getByRole("time")).toHaveText(`(${day(worst.at) === day(to) ? "" : `${day(worst.at)} `}${clock(worst.at)})`);
    }
    await page.screenshot({ path: testInfo.outputPath(`${range}.png`), fullPage: true });
  }
});

test("el período queda en la dirección y no hace falta recargar", async ({ page, server }) => {
  await page.goto("/servers/1/jugadores");
  await open(page);
  await page.evaluate(() => Object.assign(window, { sinRecargar: true }));
  await expect(period(page, "24 horas")).toHaveAttribute("aria-pressed", "true");
  const worst = async (range: HistoryRange) => show("tps", (await server.metricsHistory(range)).summary.tps!.worst.value);
  for (const [range, name] of [["7d", "7 días"], ["30d", "30 días"]] as const) {
    await period(page, name).click();
    await expect(page).toHaveURL(`/servers/1/graficos?periodo=${range}`);
    await expect(period(page, name)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(`Cada punto resume hasta ${range === "7d" ? "1 h" : "4 h"}`)).toBeVisible();
    await expect(cards(page)[0]!).toContainText(`Peor momento: ${await worst(range)}`);
  }
  expect(await page.evaluate(() => "sinRecargar" in window)).toBe(true);
  await page.reload();
  await expect(period(page, "30 días")).toHaveAttribute("aria-pressed", "true");
  await expect(cards(page)[0]!).toContainText(`Peor momento: ${await worst("30d")}`);
  await period(page, "24 horas").click();
  await expect(page).toHaveURL("/servers/1/graficos");
  // Como el orden y el filtro de Jugadores, cambiar el período no deja pasos para volver atrás.
  await page.goBack();
  await expect(page).toHaveURL("/servers/1/jugadores");
});

test("si se elige otro período antes de que llegue el anterior, queda el último", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let answered = () => {};
  const late = new Promise<void>((resolve) => (answered = resolve));
  await page.route("**/api/servers/1/action", async (route) => {
    const isWeek = route.request().postData()?.includes('"7d"');
    if (isWeek) await held;
    await route.continue();
    if (isWeek) answered();
  });
  await open(page);
  await period(page, "7 días").click();
  // Mientras llega, los datos de antes siguen a la vista.
  await expect(page.locator("[aria-busy=true]")).toContainText("Cada punto resume hasta 5 min");
  await period(page, "30 días").click();
  await expect(page.getByText("Cada punto resume hasta 4 h")).toBeVisible();
  const arrived = page.waitForResponse((response) => response.request().postData()?.includes('"7d"') ?? false);
  release();
  await late;
  await (await arrived).finished();
  await expect(page.getByText("Cada punto resume hasta 4 h")).toBeVisible();
  await expect(period(page, "30 días")).toHaveAttribute("aria-pressed", "true");
});

test("con el mouse se señala el mismo momento en los cuatro gráficos", async ({ page, server }) => {
  await open(page, "/servers/1/graficos?periodo=7d");
  const history = await server.metricsHistory("7d");
  const moments = historyMoments(history);
  for (const [chart, index] of [[0, 20], [1, 90], [3, moments.length - 3]] as const) {
    await pointAt(page, chart, history, middle(moments[index]!));
    await expectPointed(page, moments[index]!, history);
  }
  await page.screenshot({ path: test.info().outputPath("senalado.png"), fullPage: true });
  // Al salir vuelve el último dato, sin la marca.
  await page.mouse.move(5, 5);
  await expect(page.locator("[data-pointed]")).toHaveCount(0);
  await expect(readings(page).locator("strong")).toHaveText(valuesAt(moments.at(-1)!));
  for (const reading of await readings(page).all()) await expect(reading).toContainText("Último dato");
});

test("con un clic, el momento queda fijo aunque el mouse siga, y otro clic lo cambia o lo suelta", async ({ page, server }) => {
  await open(page);
  const history = await server.metricsHistory("24h");
  const moments = historyMoments(history);
  await pointAt(page, 1, history, middle(moments[50]!));
  await page.mouse.down();
  await page.mouse.up();
  // El mouse pasa por ese gráfico, por otro, y sale.
  await pointAt(page, 1, history, middle(moments[200]!), { steps: 15 });
  await expectPointed(page, moments[50]!, history);
  await pointAt(page, 2, history, middle(moments[100]!), { steps: 15 });
  await expectPointed(page, moments[50]!, history);
  await page.mouse.move(5, 5, { steps: 15 });
  await expectPointed(page, moments[50]!, history);
  await page.keyboard.press("ArrowRight");
  await expectPointed(page, moments[51]!, history);

  await pointAt(page, 3, history, middle(moments[200]!), { steps: 5 });
  await page.mouse.down();
  await page.mouse.up();
  await expectPointed(page, moments[200]!, history);
  // Con el botón apretado se arrastra.
  await page.mouse.down();
  await pointAt(page, 3, history, middle(moments[150]!), { steps: 15 });
  await page.mouse.up();
  await expectPointed(page, moments[150]!, history);

  await page.getByRole("heading", { name: "Gráficos" }).click();
  await expect(page.locator("[data-pointed]")).toHaveCount(0);
  await pointAt(page, 0, history, middle(moments[100]!), { steps: 5 });
  await expectPointed(page, moments[100]!, history);
});

test("se recorre con el teclado, y un hueco es un paso más", async ({ page, server }) => {
  await open(page, "/servers/1/graficos?periodo=7d");
  const moments = historyMoments(await server.metricsHistory("7d"));
  const gap = moments.findLastIndex(({ point }) => !point);
  await page.getByRole("button", { name: "Ver como tabla" }).focus();
  await page.keyboard.press("Tab");
  await expect(sliders(page).first()).toBeFocused();
  // Arranca en lo último.
  await expectPointed(page, moments.at(-1)!);

  for (let i = moments.length - 2; i >= gap - 1; i--) {
    await page.keyboard.press("ArrowLeft");
    await expect(sliders(page).first()).toHaveAttribute("aria-valuenow", String(i));
    await expectPointed(page, moments[i]!);
  }
  const { from, to } = moments[gap - 1]!;
  await expect(sliders(page).first()).toHaveAttribute("aria-valuetext", new RegExp(`${clock(from)} a ${clock(to)}: ${valuesAt(moments[gap - 1]!)[0]}$`));

  // Con Tab se pasa al gráfico siguiente sin perder el momento.
  await page.keyboard.press("Tab");
  await expect(sliders(page).nth(1)).toBeFocused();
  await expectPointed(page, moments[gap - 1]!);
  await page.keyboard.press("PageDown");
  await expectPointed(page, moments[gap - 13]!);
  await page.keyboard.press("PageDown");
  await page.keyboard.press("PageUp");
  await expectPointed(page, moments[gap - 13]!);
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowLeft");
  await expectPointed(page, moments[0]!);
  await page.keyboard.press("End");
  await expectPointed(page, moments.at(-1)!);
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await expect(page.locator("[data-pointed]")).toHaveCount(0);
});

test("el rato apagado se ve como un hueco en los tres períodos, y ahí no hay valores", async ({ page, server }) => {
  for (const [range, gaps] of [["24h", 1], ["7d", 1], ["30d", 2]] as const) {
    await open(page, `/servers/1/graficos?periodo=${range}`);
    const history = await server.metricsHistory(range);
    const gap = historyMoments(history).findLast(({ point }) => !point)!;
    for (const slider of await sliders(page).all()) {
      await expect(drawn(slider)).toHaveCount(gaps + 1);
      await expect(slider.locator("[data-gap]")).toHaveCount(gaps);
      // Por más corto que sea, el hueco corta la línea: es lo que se ve de arriba a abajo en su lugar.
      const box = (await slider.locator("[data-gap]").last().boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(2);
      for (const height of [0.02, 0.3, 0.6, 0.98]) expect(await topmost(page, box.x + box.width / 2, box.y + height * box.height)).toBe("gap");
    }
    await pointAt(page, 0, history, middle(gap));
    await expectPointed(page, gap);
    await expect(readings(page).locator("strong")).toHaveText(Array(4).fill("Sin datos"));
  }
  await page.screenshot({ path: test.info().outputPath("hueco.png"), fullPage: true });
});

test("los mismos datos están en una tabla, con lo más nuevo arriba", async ({ page, server }) => {
  await open(page, "/servers/1/graficos?periodo=30d");
  await page.getByRole("button", { name: "Ver como tabla" }).click();
  await expect(sliders(page)).toHaveCount(0);
  const history = await server.metricsHistory("30d");
  const moments = historyMoments(history).reverse();
  await expect(table(page).getByRole("columnheader")).toHaveText(["Momento", "TPS", "Memoria", "Procesador", "Jugadores"]);
  const rows = table(page).getByRole("row");
  // Una fila de títulos, el promedio, el peor momento y cada momento.
  await expect(rows).toHaveCount(moments.length + 3);
  expect(await cellsOf(rows.nth(1))).toEqual(["Promedio", ...MEASURES.map((measure) => show(measure, history.summary[measure]!.average))]);
  for (const measure of MEASURES) {
    const { value, at } = history.summary[measure]!.worst;
    // Se llama igual que en el gráfico.
    await expect(rows.nth(2)).toContainText(new RegExp(`${show(measure, value)}\\s*${measure === "players" ? "Momento con más gente\\s*" : ""}(${day(at)} )?${clock(at)}`));
  }
  const shown = await rows.evaluateAll((all) => all.slice(3).map((row) => [...row.children].map((cell) => (cell as HTMLElement).innerText)));
  for (const [i, moment] of moments.entries()) {
    const [time, ...values] = shown[i]!;
    expect(time).toContain(clock(moment.from));
    expect(time).toContain(clock(moment.to));
    expect(values).toEqual(moment.point ? valuesAt(moment) : ["Sin datos"]);
  }
  await page.screenshot({ path: test.info().outputPath("tabla.png") });

  // La tabla también cambia con el período, y se puede volver a los gráficos.
  await period(page, "7 días").click();
  await expect(rows).toHaveCount(historyMoments(await server.metricsHistory("7d")).length + 3);
  await page.getByRole("button", { name: "Ver gráficos" }).click();
  await expect(sliders(page)).toHaveCount(4);
});

test("sigue solo: a medida que pasa el tiempo suma lo nuevo, y lo señalado no se corre", async ({ page, server }) => {
  await open(page);
  const moments = historyMoments(await server.metricsHistory("24h"));
  await sliders(page).first().focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  const chosen = moments.at(-3)!;
  await expectPointed(page, chosen);

  wait(server, 600);
  await stopServer(server);
  wait(server, 600);
  await server.start();
  const lines = drawn(sliders(page).first());
  // Ese apagado ya es otro hueco. Prendido de nuevo, todavía no se midió nada.
  await expect(page.locator("[data-gap]")).toHaveCount(8);
  await expect(lines).toHaveCount(2);
  await expectPointed(page, chosen);
  wait(server, 120);
  await server.kick((await server.players()).find(({ status }) => status === "online")!.name);
  await expect(lines).toHaveCount(3);
  await expectPointed(page, chosen);
});

/** Lo que contrasta un color con otro para quien no distingue los colores: solo cuenta cuán claros son. */
function contrast(a: string, b: string) {
  const light = (color: string) => {
    const [red, green, blue] = color.match(/[\d.]+/g)!.slice(0, 3).map((value) => {
      const part = Number(value) / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const [dark, bright] = [light(a), light(b)].sort((x, y) => x - y);
  return (bright! + 0.05) / (dark! + 0.05);
}

test("se entiende sin distinguir colores", async ({ page, server }) => {
  await open(page);
  const history = await server.metricsHistory("24h");
  await pointAt(page, 0, history, NOW - HOUR);
  const card = await cards(page)[0]!.evaluate((element) => getComputedStyle(element).backgroundColor);
  const color = (selector: string, property: "stroke" | "borderBottomColor" | "borderLeftColor") =>
    page.locator(selector).first().evaluate((element, name) => getComputedStyle(element)[name], property);
  for (const [selector, property] of [["[data-line]", "stroke"], ["[data-gap]", "borderBottomColor"], ["[data-pointed]", "borderLeftColor"], ["[data-dot]", "borderBottomColor"]] as const) {
    expect(contrast(await color(selector, property), card), selector).toBeGreaterThanOrEqual(3);
  }
  // También con los colores que fuerza el sistema, que borran los fondos.
  await page.emulateMedia({ forcedColors: "active" });
  const background = await cards(page)[0]!.evaluate((element) => getComputedStyle(element).backgroundColor);
  for (const [selector, property] of [["[data-line]", "stroke"], ["[data-gap]", "borderBottomColor"], ["[data-pointed]", "borderLeftColor"], ["[data-dot]", "borderBottomColor"]] as const) {
    expect(contrast(await color(selector, property), background), selector).toBeGreaterThanOrEqual(3);
  }
  await page.emulateMedia({ forcedColors: "none" });
  const vision = await page.context().newCDPSession(page);
  await vision.send("Emulation.setEmulatedVisionDeficiency", { type: "achromatopsia" });
  await page.screenshot({ path: test.info().outputPath("sin-colores.png"), fullPage: true });
});

/** Cambia el server simulado por uno de verdad, con lo que ya guardó su agente. Los ratos van en milisegundos antes de ahora. */
async function watchRealServer(
  panel: { stopAgent: () => Promise<void>; startAgent: (server: RealServer) => Promise<void> },
  stretches: ({ from: number; to: number } & Partial<Omit<MetricsSample, "at">>)[] | null,
) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  const start = Math.floor(NOW / MINUTE) * MINUTE;
  let now = start;
  const history = stretches && History.open(join(dir, "history.sqlite"), () => now);
  for (const { from, to, ...values } of stretches ?? []) {
    for (now = start - from; now < start - to; now += MINUTE) {
      // Los valores del verdadero vienen con decimales.
      history!.addMinute({ at: now, tps: 19.94, memoryMb: 2711, cpuPercent: 12.3, players: 1, ...values });
    }
  }
  now = NOW;
  const server = new RealServer({
    service: async () => parseService(systemctlShow("prendido", { activeAt: start - 2 * HOUR })),
    askGame: async () => ({ version: "Paper 26.4", playersOnline: 1, maxPlayers: 20, names: [] }),
    history,
    now: () => now,
  });
  await server.look();
  await panel.stopAgent();
  await panel.startAgent(server);
  const clean = () => {
    history?.close();
    rmSync(dir, { recursive: true, force: true });
  };
  return { server, clean };
}

test("con el historial de un server de verdad que recién empieza, dice desde cuándo hay y se ve igual de bien", async ({ page, panel }, testInfo) => {
  const { clean } = await watchRealServer(panel, [
    { from: 30 * HOUR, to: 24 * HOUR },
    // Entre un apagado y otro llegó a medir un solo minuto.
    { from: 16 * HOUR, to: 16 * HOUR - MINUTE, players: 3 },
    { from: 8 * HOUR, to: 5 * HOUR, cpuPercent: 64.7, tps: 11.26, memoryMb: 4870 },
    // RCON dejó de contestar: falta solo el TPS.
    { from: 5 * HOUR, to: 4 * HOUR, tps: null },
    { from: 4 * HOUR, to: 0 },
  ]);
  await open(page, "/servers/1/graficos?periodo=7d");
  await expect(page.getByText(`Hay historial desde el 30/1 a las ${clock(NOW - 30 * HOUR)}.`)).toBeVisible();
  const [tps, memory, , players] = cards(page);
  await expect(tps!).toContainText(`Peor momento: 11,3 (${clock(NOW - 5 * HOUR - MINUTE)})`);
  await expect(memory!).toContainText("Peor momento: 4,8 GB");
  // No se sabe el máximo de memoria: la escala sale de lo medido.
  await expect(memory!).toContainText("6 GB");
  // Tres ratos medidos, y en el TPS uno más por el que falta.
  await expect(drawn(memory!)).toHaveCount(3);
  await expect(memory!.locator("[data-gap]")).toHaveCount(3);
  await expect(drawn(tps!)).toHaveCount(4);
  await expect(tps!.locator("[data-gap]")).toHaveCount(4);
  await page.screenshot({ path: testInfo.outputPath("verdadero-7d.png"), fullPage: true });

  // El minuto suelto se ve en cualquier período, y se puede señalar.
  for (const [range, length] of [["30d", 30 * DAY], ["7d", 7 * DAY], ["24h", DAY]] as const) {
    await open(page, `/servers/1/graficos?periodo=${range}`);
    const single = players!.locator("[data-loose]").last();
    const { strokeWidth, strokeLinecap } = await single.evaluate((dot) => {
      const { strokeWidth, strokeLinecap } = getComputedStyle(dot);
      return { strokeWidth, strokeLinecap };
    });
    expect([strokeWidth, strokeLinecap]).toEqual(["6px", "round"]);
    // Los huecos de los costados no lo tapan: a la altura de 3 jugadores de 4 se ve el punto, y al lado el hueco.
    const box = (await players!.getByRole("slider").boundingBox())!;
    const x = box.x + (1 - (16 * HOUR + 20_000 - MINUTE / 2) / length) * box.width;
    expect(await topmost(page, x, box.y + box.height / 4)).toBe("loose");
    expect(await topmost(page, x + 4, box.y + box.height / 4)).toBe("gap");
    // Duró menos que un píxel, y el mouse va de a píxeles enteros: se lo señala en todo el ancho del punto.
    for (const pixel of [-2, 0, 2]) {
      await page.mouse.move(Math.round(x) + pixel, Math.round(box.y + 60));
      await expect(readings(page).nth(3)).toContainText(clock(NOW - 16 * HOUR));
      await expect(readings(page).nth(3).locator("strong")).toHaveText("3");
    }
    await page.mouse.move(Math.round(x) + 4, Math.round(box.y + 60));
    await expect(readings(page).nth(3).locator("strong")).toHaveText("Sin datos");
  }
  await expect(page.getByText(/Hay historial desde/)).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("verdadero-24h.png"), fullPage: true });
  await page.getByRole("button", { name: "Ver como tabla" }).click();
  await expect(table(page).getByRole("row").filter({ hasText: clock(NOW - 5 * HOUR) }).first()).toContainText("Sin datos");
  clean();
});

test("con demasiados huecos, cada gráfico marca solo los suyos y ninguna línea los tapa", async ({ page, panel }, testInfo) => {
  // Doce horas en que el TPS falta minuto por medio, y otras doce en que el server se cae cada tres minutos.
  const noTps = Array.from({ length: 360 }, (_, i) => 48 * HOUR - 2 * i * MINUTE).flatMap((from) => [
    { from, to: from - MINUTE },
    { from: from - MINUTE, to: from - 2 * MINUTE, tps: null },
  ]);
  const falling = Array.from({ length: 240 }, (_, i) => 24 * HOUR - 3 * i * MINUTE).map((from) => ({ from, to: from - 2 * MINUTE }));
  const { server, clean } = await watchRealServer(panel, [{ from: 60 * HOUR, to: 48 * HOUR }, ...noTps, { from: 36 * HOUR, to: 24 * HOUR }, ...falling, { from: 12 * HOUR, to: 0 }]);
  await open(page, "/servers/1/graficos?periodo=7d");
  const history = await server.metricsHistory("7d");
  const moments = historyMoments(history);
  const joined = (measure: Measure) => moments.filter(({ point }) => point && hasHoles(point, measure));
  const onlyTps = joined("tps").find(({ point }) => !hasHoles(point!, "memoryMb"))!;

  await pointAt(page, 1, history, middle(onlyTps));
  await expectPointed(page, onlyTps, history);
  await expect(readings(page).nth(0)).toContainText("con huecos");
  for (const i of [1, 2, 3]) await expect(readings(page).nth(i)).not.toContainText("con huecos");
  const everything = joined("memoryMb")[5]!;
  await pointAt(page, 1, history, middle(everything));
  await expectPointed(page, everything, history);
  for (const reading of await readings(page).all()) await expect(reading).toContainText("con huecos");
  await page.mouse.move(5, 5);
  await page.screenshot({ path: testInfo.outputPath("con-huecos.png"), fullPage: true });

  /** Lo que se ve en cada píxel de un rato, a la altura de un valor que no cambió en todo el rato. */
  const seen = async (chart: number, y: number, from: number, to: number) => {
    const box = (await sliders(page).nth(chart).boundingBox())!;
    const x = (ago: number) => box.x + (1 - ago / (7 * DAY)) * box.width;
    const all = [];
    for (let pixel = Math.ceil(x(from)) + 2; pixel < x(to) - 2; pixel++) all.push(await topmost(page, pixel, box.y + (1 - y) * box.height));
    return all;
  };
  // En la memoria la línea sigue de largo mientras falta el TPS. En el TPS, y en los dos cuando se cae, no hay ninguna línea.
  const memory = 2711 / (4 * 1024);
  expect(new Set(await seen(1, memory, 48 * HOUR, 36 * HOUR))).toEqual(new Set(["line"]));
  for (const pixels of [await seen(0, 19.94 / 20, 48 * HOUR, 36 * HOUR), await seen(0, 19.94 / 20, 24 * HOUR, 12 * HOUR), await seen(1, memory, 24 * HOUR, 12 * HOUR)]) {
    expect(pixels).not.toContain("line");
    expect(pixels.filter((mark) => mark === "gap").length, pixels.join(" ")).toBeGreaterThanOrEqual(pixels.length / 3);
  }

  await page.getByRole("button", { name: "Ver como tabla" }).click();
  const row = table(page).getByRole("row").filter({ hasText: `${clock(onlyTps.from)} a ${clock(onlyTps.to)}` }).first();
  await expect(row.getByRole("cell")).toHaveText(MEASURES.map((measure) => show(measure, onlyTps.point![measure]!) + (measure === "tps" ? ", con huecos" : "")));
  clean();
});

test("sin nada guardado todavía lo dice, en vez de mostrar gráficos vacíos", async ({ page, panel }) => {
  const { clean } = await watchRealServer(panel, []);
  await open(page);
  await expect(page.getByText("Todavía no hay historial: el agente guarda una muestra por minuto mientras el server está prendido.")).toBeVisible();
  await expect(sliders(page)).toHaveCount(0);
  clean();
});

test("si el historial es de antes del período, dice que ahí no hay datos", async ({ page, panel }) => {
  const { clean } = await watchRealServer(panel, [{ from: 3 * DAY, to: 2 * DAY }]);
  await open(page);
  await expect(page.getByText("En este período no hay datos")).toBeVisible();
  await expect(sliders(page)).toHaveCount(0);
  await period(page, "7 días").click();
  await expect(sliders(page)).toHaveCount(4);
  clean();
});

test("si el agente no puede leer lo guardado, dice por qué no hay gráficos", async ({ page, panel }) => {
  const { clean } = await watchRealServer(panel, null);
  await open(page);
  await expect(page.getByText("El agente no puede leer el historial guardado.")).toBeVisible();
  await expect(sliders(page)).toHaveCount(0);
  clean();
});

test("si se corta el agente al cambiar de período no muestra los datos de otro, y al volver los trae solo", async ({ page, panel }) => {
  await open(page);
  await panel.stopAgent();
  await period(page, "7 días").click();
  await expect(page.getByRole("main").getByText("El agente no responde. Fijate que esté corriendo.", { exact: true })).toBeVisible();
  await expect(sliders(page)).toHaveCount(0);
  await panel.startAgent();
  await expect(page.getByText("Cada punto resume hasta 1 h")).toBeVisible();
  await expect(sliders(page)).toHaveCount(4);
});
