import type { Page } from "@playwright/test";
import type { SimulatedServer } from "../agent/simulated-server.ts";
import { wait } from "../test/panel.ts";
import { DEMO_MEMBER } from "../src/lib/demo.ts";
import { describeActivity } from "../src/lib/activity.ts";
import { expect, test } from "./fixtures.ts";
import { idsShown, pageAs, readAll, rows } from "./helpers.ts";

const ZONE = "Asia/Tokyo";
test.use({ timezoneId: ZONE });
test.beforeEach(async ({ logIn }) => logIn());

const older = (page: Page) => page.getByRole("button", { name: "Ver más atrás" });
const text = (at: number, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString("es-AR", { timeZone: ZONE, hourCycle: "h23", ...options });

const everything = (server: SimulatedServer) => readAll((query) => server.activityPage({ ...query, commands: true }), describeActivity);

test("la bitácora va por día, y se puede ir hacia atrás hasta los 30 días", async ({ page, server }) => {
  await page.goto("/servers/1");
  await page.getByRole("link", { name: "Ver toda" }).click();
  await expect(page).toHaveURL("/servers/1/bitacora");
  await expect(page.getByRole("heading", { name: "Bitácora", level: 1 })).toBeVisible();
  const all = await everything(server);

  // Los días y las horas son los del navegador.
  const { now } = await server.status();
  const days = page.getByRole("main").getByRole("heading", { level: 2 });
  const firstDay = text(all[0]!.at, { day: "numeric", month: "long" });
  await expect(days.first()).toHaveText(`${firstDay === text(now, { day: "numeric", month: "long" }) ? "Hoy" : "Ayer"}, ${firstDay}`);
  await expect(rows(page).first()).toHaveText(`${text(all[0]!.at, { timeStyle: "medium" })} ElZorro entró`);

  await expect(older(page)).toBeVisible();
  expect((await idsShown(page)).length).toBeLessThan(all.length);
  while (await older(page).isVisible()) {
    const before = await rows(page).count();
    await older(page).click();
    await expect.poll(() => rows(page).count()).toBeGreaterThan(before);
  }
  await expect(page.getByText("Se guardan los últimos 30 días.")).toBeFocused();
  expect(await idsShown(page)).toEqual(all.map(({ id }) => id));
  expect(await days.count()).toBe(new Set(all.map(({ at }) => text(at, { dateStyle: "short" }))).size);
  await expect(rows(page).filter({ hasText: "El server se cayó y volvió solo" })).toHaveCount(1);
});

test("la bitácora se filtra por jugador y por lo que pasó, también al ir hacia atrás", async ({ page, server }) => {
  const all = await everything(server);
  const wanted = (keep: (entry: (typeof all)[number]) => unknown) => all.filter(keep).map(({ id }) => id);
  await page.goto("/servers/1/bitacora");
  const player = page.getByRole("combobox", { name: "Quién" });
  await expect(player.getByRole("option")).toHaveText(["Todos", "Cactus_7", "ElZorro", "Lunita22", "MateAmargo", "PampaDev", "RompeTodo99"]);

  await page.getByRole("button", { name: "El server" }).click();
  await expect.poll(() => idsShown(page)).toEqual(wanted((entry) => !entry.player || /el server$/.test(entry.text)));
  await page.getByRole("button", { name: "Desde el panel" }).click();
  await expect.poll(() => rows(page).allTextContents().then((texts) => texts.map((text) => text.split(" ").slice(1).join(" ")))).toEqual([
    "MateAmargo prendió el server", "ElZorro apagó el server", 'MateAmargo mandó "time set day"', 'MateAmargo mandó "say mañana a la noche hay evento"',
    'MateAmargo mandó un "authme". Lo que escribió no se guarda: puede tener una contraseña', "MateAmargo baneó a RompeTodo99", "ElZorro prendió el server", "MateAmargo apagó el server",
  ]);
  await page.getByRole("button", { name: "El server" }).click();
  await player.selectOption("Lunita22");
  await expect(page.getByText("No hay nada con esos filtros.")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Todo", exact: true }).click();
  await expect.poll(() => idsShown(page)).toEqual(wanted((entry) => entry.player === "Lunita22"));
  await player.selectOption("Todos");
  await page.getByRole("button", { name: "Entradas y salidas" }).click();
  const people = wanted((entry) => /^(entró|salió)$/.test(entry.text));
  await expect.poll(() => idsShown(page)).toEqual(people.slice(0, 50));
  await older(page).click();
  await expect.poll(() => idsShown(page)).toEqual(people.slice(0, 100));

  // Lo elegido queda en la dirección: recargar no lo pierde.
  await player.selectOption("ElZorro");
  await expect(page).toHaveURL("/servers/1/bitacora?jugador=ElZorro&ver=gente");
  await page.reload();
  await expect.poll(() => idsShown(page)).toEqual(wanted((entry) => entry.player === "ElZorro" && !/el server$/.test(entry.text)));
  await expect(player).toHaveValue("ElZorro");
  await expect(page.getByRole("button", { name: "Entradas y salidas" })).toHaveAttribute("aria-pressed", "true");
});

test("quien ve la consola encuentra los comandos con su filtro, y el texto se ve tal cual", async ({ page, browser, panel, server }) => {
  const html = '<img src=x onerror="document.title=1"> <b>hola</b>';
  server.recordAction({ kind: "command", command: "time set day", by: "ElZorro" });
  await page.goto("/servers/1/bitacora");
  await page.getByRole("button", { name: "Comandos" }).click();
  await expect(page).toHaveURL("/servers/1/bitacora?ver=comandos");
  await expect(rows(page)).toHaveText([/ElZorro mandó "time set day"$/, /MateAmargo mandó "time set day"$/, /MateAmargo mandó "say mañana a la noche hay evento"$/, /MateAmargo mandó un "authme"\. Lo que escribió no se guarda: puede tener una contraseña$/]);
  server.recordAction({ kind: "command", command: `say ${html}`, by: "MateAmargo" });
  await expect(rows(page).first()).toContainText(`MateAmargo mandó "say ${html}"`);
  await expect(rows(page).getByRole("img")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Quién" }).selectOption("ElZorro");
  await expect(rows(page)).toHaveCount(1);
  await page.reload();
  await expect(rows(page)).toHaveCount(1);

  // Más de una página: ir hacia atrás también los trae.
  for (let i = 0; i < 60; i++) server.recordAction({ kind: "command", command: `say ${i}`, by: "MateAmargo" });
  await page.goto("/servers/1/bitacora");
  await expect(rows(page)).toHaveCount(50);
  await older(page).click();
  await expect(page.getByText('ElZorro mandó "time set day"')).toBeVisible();

  const member = await pageAs(browser, panel, DEMO_MEMBER);
  await member.goto("/servers/1/bitacora?ver=comandos");
  await expect(rows(member).first()).toContainText("ElZorro entró");
  await expect(member.getByRole("button", { name: "Desde el panel" })).toBeVisible();
  await expect(member.getByRole("button", { name: "Comandos" })).toHaveCount(0);
  await expect(member.getByText("mandó")).toHaveCount(0);
});

test("la bitácora manda al historial de tramposos, que va aparte", async ({ page }) => {
  await page.goto("/servers/1/bitacora");
  await page.getByRole("link", { name: "historial de tramposos" }).click();
  await expect(page).toHaveURL("/servers/1/tramposos");
});

test("si el agente no contesta al filtrar, lo dice y no muestra lo que no corresponde", async ({ page, panel }) => {
  await page.goto("/servers/1/bitacora");
  await expect(rows(page).first()).toBeVisible();
  await panel.stopAgent();
  await page.getByRole("button", { name: "El server" }).click();
  await expect(page.getByRole("status").filter({ hasText: "agente" }).first()).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

test("lo nuevo aparece solo, sin mover lo que se está leyendo ni salirse de los filtros", async ({ page, server }) => {
  await page.goto("/servers/1/bitacora");
  await expect(rows(page).first()).toContainText("ElZorro entró");
  server.join("Cactus_7");
  await expect(rows(page).first()).toContainText("Cactus_7 entró");

  await older(page).scrollIntoViewIfNeeded();
  const reading = rows(page).nth(40);
  const { id, y } = { id: await reading.getAttribute("data-id"), y: (await reading.boundingBox())!.y };
  const before = await rows(page).count();
  for (let i = 0; i < 10; i++) {
    await server.kick("Cactus_7");
    server.join("Cactus_7");
  }
  await expect(rows(page)).toHaveCount(before + 20);
  expect((await page.locator(`[data-id="${id}"]`).boundingBox())!.y).toBeCloseTo(y, 0);
  // Lo que se sumó arriba no corre las páginas de abajo.
  const all = await everything(server);
  await older(page).click();
  await expect.poll(() => idsShown(page)).toEqual(all.slice(0, before + 70).map((entry) => entry.id));

  await page.getByRole("button", { name: "El server" }).click();
  await expect(rows(page).filter({ hasText: "entró" })).toHaveCount(0);
  await server.kick("Cactus_7");
  server.crash();
  await expect(rows(page).first()).toContainText("El server se cayó");
  wait(server, 6);
  await expect(rows(page).first()).toContainText("El server se cayó y volvió solo");
  await expect(rows(page).filter({ hasText: "salió" })).toHaveCount(0);
});

test("después de un corte largo la bitácora no queda salteada", async ({ page, panel, server }) => {
  await page.goto("/servers/1/bitacora");
  await expect(rows(page).first()).toContainText("ElZorro entró");
  await panel.stopAgent();
  await expect(page.getByText(/El agente no responde/).first()).toBeVisible();
  for (let i = 0; i < 40; i++) {
    server.join("Cactus_7");
    await server.kick("Cactus_7");
  }
  await panel.startAgent();
  const all = (await everything(server)).map(({ id }) => id);
  await expect.poll(() => idsShown(page).then((ids) => ids[0])).toBe(all[0]);
  const shown = await idsShown(page);
  expect(shown).toEqual(all.slice(0, shown.length));
});

test("si se cambia de filtro mientras carga más atrás, no queda nada salteado", async ({ page, server }) => {
  const all = (await everything(server)).map(({ id }) => id);
  await page.goto("/servers/1/bitacora");
  await older(page).click();
  // Dos páginas son 100 cosas, y una caída con su arranque es un solo renglón.
  await expect.poll(() => idsShown(page)).toEqual(all.slice(0, 99));
  // La página que sigue tarda en llegar.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const answered = page.waitForResponse((response) => response.request().postData()?.includes("before") ?? false);
  await page.route("**/action", async (route) => {
    if (route.request().postData()?.includes("before")) await held;
    await route.continue();
  });
  await older(page).click();
  await page.getByRole("button", { name: "El server" }).click();
  await expect(rows(page).filter({ hasText: "entró" })).toHaveCount(0);
  await page.getByRole("button", { name: "Todo", exact: true }).click();
  await expect.poll(() => idsShown(page)).toEqual(all.slice(0, 49));
  release();
  await answered;
  await older(page).click();
  await expect.poll(() => idsShown(page)).toEqual(all.slice(0, 99));
});

test("en el filtro están los que aparecen y los que van entrando, aunque el agente no estuviera al abrir", async ({ page, panel }) => {
  const options = page.getByRole("combobox", { name: "Quién" }).getByRole("option");
  await panel.stopAgent();
  await page.goto("/servers/1/bitacora");
  await expect(options).toHaveText(["Todos"]);
  // Uno que solo está en la lista, porque hace mucho que no entra. A los demás se los ve pasar.
  await page.route("**/action", (route) => (route.request().postData()?.includes("activity.players") ? route.fulfill({ json: { data: ["Gaucho_5"] } }) : route.continue()));
  await panel.startAgent();
  await expect(options).toHaveText(["Todos", "Cactus_7", "ElZorro", "Gaucho_5", "Lunita22", "MateAmargo", "PampaDev", "RompeTodo99"]);
  await expect(rows(page).first()).toContainText("ElZorro entró");
});
