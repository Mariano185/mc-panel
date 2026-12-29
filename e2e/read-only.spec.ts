import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { GameStatus } from "../agent/game-status.ts";
import { RealServer } from "../agent/real-server.ts";
import { parseService } from "../agent/systemd.ts";
import { readUsage } from "../agent/usage.ts";
import { systemctlShow } from "../test/systemctl.ts";
import { expect, test } from "./fixtures.ts";

const SECOND = 1000;
const landscape = (page: Page) => page.getByRole("region", { name: "Estado del server" });
const title = (page: Page) => page.getByRole("heading", { level: 1 });

/** Cambia el server simulado por uno de verdad, con el servicio y el juego de mentira. */
async function watchRealServer(panel: { stopAgent: () => Promise<void>; startAgent: (server: RealServer) => Promise<void> }) {
  const start = Math.floor(Date.now() / SECOND) * SECOND;
  const world = { service: systemctlShow("prendido", { activeAt: start - 7200 * SECOND }), game: { version: "Paper 26.4", playersOnline: 2, maxPlayers: 20, names: [] } as GameStatus | null };
  const server = new RealServer({ service: async () => parseService(world.service), askGame: async () => world.game });
  await server.look();
  await panel.stopAgent();
  await panel.startAgent(server);
  return {
    start,
    change: async (changes: Partial<typeof world>) => {
      Object.assign(world, changes);
      await server.look();
    },
  };
}

test("con un server de verdad se ve que es solo lectura, y no hay botones para cambiar nada", async ({ page, panel, logIn }, testInfo) => {
  await watchRealServer(panel);
  await logIn();
  await page.goto("/servers/1");
  await expect(page.getByText("Solo lectura: desde acá podés mirar el server, pero no cambiar nada.")).toBeVisible();
  await expect(page.getByText("Modo demo")).toHaveCount(0);
  await expect(title(page)).toHaveText("Prendido");
  await expect(landscape(page)).toContainText("Hace 2 h. Paper 26.4");
  await expect(landscape(page).getByRole("button")).toHaveCount(0);
  // Sin registro ni uso no se sabe quién juega ni cuánto gasta, pero sí cuántos son.
  await expect(page.getByRole("group", { name: "Jugadores" })).toContainText("2 de 20");
  await expect(page.getByRole("group", { name: "TPS" })).toContainText("Sin datos");
  await expect(page.getByRole("region", { name: "Jugando ahora" })).toContainText("Hay 2 jugadores conectados, pero no se sabe quiénes son.");
  await page.screenshot({ path: testInfo.outputPath("inicio.png"), fullPage: true });
});

test("si Docker no contesta la página lo dice, y cuando vuelve se entera sin recargar", async ({ page, panel, logIn }) => {
  let down = true;
  const service = async () => {
    if (down) throw new Error("Docker no contesta.");
    return parseService(systemctlShow("prendido"));
  };
  const server = new RealServer({ service, silentAs: "docker_silent", askGame: async () => ({ version: "Paper 26.4", playersOnline: 0, maxPlayers: 20, names: [] }) });
  await panel.stopAgent();
  await panel.startAgent(server);
  await logIn();
  await page.goto("/servers/1");
  await expect(title(page)).toHaveText("Con problemas");
  await expect(landscape(page)).toContainText("No se sabe cómo está el server: Docker no contesta.");
  down = false;
  await server.look();
  await expect(title(page)).toHaveText("Prendido");
  await expect(landscape(page)).not.toContainText("Docker");
});

test("sin RCON el TPS queda sin datos, y la memoria y el procesador se ven igual", async ({ page, panel, logIn }) => {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  cpSync(new URL("../agent/samples/cgroup/", import.meta.url), dir, { recursive: true });
  const start = Math.floor(Date.now() / SECOND) * SECOND;
  const service = `${systemctlShow("prendido", { activeAt: start - 7200 * SECOND })}ControlGroup=/servicio\n`;
  const server = new RealServer({
    service: async () => parseService(service),
    askGame: async () => ({ version: "Paper 26.4", playersOnline: 2, maxPlayers: 20, names: [] }),
    rconSettings: async () => null,
    usage: () => readUsage(dir),
    cpus: 4,
  });
  await server.look();
  await server.measureUsage();
  // Un segundo con medio procesador de los cuatro.
  const cpu = join(dir, "cpu.stat");
  writeFileSync(cpu, readFileSync(cpu, "utf8").replace(/^usage_usec (\d+)$/m, (_, usec) => `usage_usec ${Number(usec) + 500_000}`));
  await new Promise((resolve) => setTimeout(resolve, SECOND));
  await server.look();
  await server.measureUsage();
  await panel.stopAgent();
  await panel.startAgent(server);
  await logIn();
  await page.goto("/servers/1");
  await expect(page.getByRole("group", { name: "TPS" })).toContainText("Sin datos");
  await expect(page.getByRole("group", { name: "Memoria" })).toContainText(/^Memoria2 ?GB/);
  await expect(page.getByRole("group", { name: "Procesador" })).toContainText(/^Procesador\d+(,\d)? ?%/);
  rmSync(dir, { recursive: true, force: true });
});

test("el panel sigue lo que se le hace al server por fuera", async ({ page, panel, logIn }) => {
  const { start, change } = await watchRealServer(panel);
  await logIn();
  await page.goto("/servers/1");
  await expect(title(page)).toHaveText("Prendido");

  await change({ service: systemctlShow("apagado pedido", { endedAt: start }), game: null });
  await expect(title(page)).toHaveText("Guardando el mundo…");
  await expect(landscape(page)).toContainText("Puede tardar hasta 3 min");
  await expect(page.getByRole("region", { name: "Jugando ahora" })).toContainText("El server no está prendido");
  await change({ service: systemctlShow("apagado") });
  await expect(title(page)).toHaveText("Apagado");
  await expect(landscape(page)).toContainText(/\. Nadie puede entrar$/);

  await change({ service: systemctlShow("prendido", { startedAt: start, activeAt: start }) });
  await expect(title(page)).toHaveText("Prendiendo…");
  await change({ game: { version: "Paper 26.4", playersOnline: 1, maxPlayers: 20, names: [] } });
  await expect(title(page)).toHaveText("Prendido");
  await expect(page.getByRole("region", { name: "Jugando ahora" })).toContainText("Hay 1 jugador conectado, pero no se sabe quién es.");

  await change({ service: systemctlShow("esperando para volver", { startedAt: start + SECOND, activeAt: start, endedAt: start }), game: null });
  await expect(title(page)).toHaveText("Prendiendo…");
  await expect(landscape(page)).toContainText("Se cayó y está volviendo a prender.");
  await expect(page.getByRole("region", { name: "Bitácora" }).getByRole("listitem").first()).toContainText("El server se cayó");

  await change({ service: systemctlShow("cortado a la fuerza", { offAt: start }) });
  await expect(title(page)).toHaveText("Con problemas");
  await expect(landscape(page)).toContainText("El apagado no terminó y el sistema lo cortó. Puede faltar lo último que se jugó.");
});

test("en solo lectura la consola no deja mandar comandos, y dice por qué", async ({ page, panel, logIn }) => {
  await watchRealServer(panel);
  await logIn();
  await page.goto("/servers/1/consola");
  const form = page.getByRole("form", { name: "Mandar un comando" });
  const field = form.getByRole("textbox", { name: "Comando" });
  await expect(field).toHaveAccessibleDescription("Solo lectura: desde acá podés mirar la consola, pero no mandar comandos.");
  await expect(field).toBeDisabled();
  await expect(form.getByRole("button", { name: "Mandar" })).toBeDisabled();
  for (const button of await page.getByRole("group", { name: "Comandos comunes" }).getByRole("button").all()) await expect(button).toBeDisabled();
});
