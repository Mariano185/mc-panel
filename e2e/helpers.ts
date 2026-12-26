import type { Page } from "@playwright/test";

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
