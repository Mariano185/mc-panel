import type { Browser, Page } from "@playwright/test";
import type { Page as LogPage } from "../agent/pages.ts";
import type { LogEntry } from "../src/lib/logs.ts";

/** Otra persona, en su propio navegador, que ya entró con esa cuenta. */
export async function pageAs(browser: Browser, panel: { url: string; cookie: (now?: number, name?: string) => string }, account: string) {
  const context = await browser.newContext({ baseURL: panel.url });
  const [name, value] = panel.cookie(undefined, account).split("=") as [string, string];
  await context.addCookies([{ name, value, url: panel.url }]);
  return context.newPage();
}

/** El texto de cada línea de la consola, sin la hora ni la marca. */
export const consoleTexts = (page: Page) =>
  page.getByRole("region", { name: "Líneas del registro" }).getByRole("listitem").evaluateAll((items) => items.map((item) => item.lastElementChild!.textContent!));

/**
 * Anota cada pedido de una acción en el momento en que sale, sin esperar respuesta. Va antes de abrir la página.
 * Devuelve cómo leer los pedidos anotados, con su acción y sus parámetros.
 */
export async function recordActions(page: Page) {
  await page.addInitScript(() => {
    const original = window.fetch;
    const sent: unknown[] = [];
    Object.assign(window, { sentActions: sent });
    window.fetch = (input, init) => {
      if (String(input).includes("/api/servers/1/action")) sent.push(JSON.parse(String(init?.body)));
      return original(input, init);
    };
  });
  return () => page.evaluate(() => (window as unknown as { sentActions: unknown[] }).sentActions);
}

/** Los renglones de la bitácora o del historial de tramposos, en su pantalla. */
export const rows = (page: Page) => page.getByRole("main").getByRole("listitem");
export const idsShown = (page: Page) => rows(page).evaluateAll((items) => items.map((item) => Number(item.dataset.id)));

/** Todo lo que tiene guardado el agente, como tiene que verse. */
export async function readAll<Item extends { id: number }>(read: (query: { before?: number }) => Promise<LogPage<Item>>, describe: (items: Item[]) => LogEntry[]) {
  const items: Item[] = [];
  for (let more = true; more; ) {
    const page = await read({ before: items[0]?.id });
    items.unshift(...page.items);
    more = page.more;
  }
  return describe(items);
}
