import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ask, serve } from "../test/agent.ts";
import { startFakeRcon, tpsReply, type Answer } from "../test/fake-rcon.ts";
import { systemctlShow } from "../test/systemctl.ts";
import type { GameStatus } from "./game-status.ts";
import { RealServer } from "./real-server.ts";
import { readRconSettings } from "./server-properties.ts";
import { parseService } from "./systemd.ts";
import { readUsage } from "./usage.ts";

const S = 1000;
const MIN = 60 * S;
const T0 = Date.UTC(2026, 0, 31, 12);
const GAME: GameStatus = { version: "Paper 26.4", playersOnline: 2, maxPlayers: 20, names: [] };
const PASSWORD = "clave-de-prueba-81z";
const GROUP = "/system.slice/minecraft.service";
const RUNNING = systemctlShow("prendido", { startedAt: T0 - 60 * MIN, activeAt: T0 - 60 * MIN }) + `ControlGroup=${GROUP}\n`;
const SAMPLES = new URL("samples/cgroup/", import.meta.url);
const CPU_SAMPLE = readFileSync(new URL("cpu.stat", SAMPLES), "utf8");

/**
 * Un server de verdad con su `server.properties`, un RCON de mentira y las lecturas del sistema en archivos de ejemplo.
 * Se controla qué hora es: el procesador se mide entre dos miradas.
 */
async function watchUsage(t: TestContext, { answer = ((_, reply) => reply(tpsReply("19.5"))) as Answer, properties = "", rconTimeoutMs = 2000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mc-panel-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rcon = await startFakeRcon(t, { password: PASSWORD, answer });
  const writeProperties = (text: string) => writeFileSync(join(dir, "server.properties"), text);
  writeProperties(properties || `#Minecraft server properties\nenable-rcon=true\nrcon.port=${rcon.port}\nrcon.password=${PASSWORD}\nserver-port=25565\n`);
  const group = join(dir, "cgroup", GROUP);
  mkdirSync(group, { recursive: true });
  cpSync(SAMPLES, group, { recursive: true });
  const world = { now: T0, game: GAME as GameStatus | null, service: RUNNING };
  const server = new RealServer({
    service: async () => parseService(world.service),
    askGame: async () => world.game,
    rconSettings: () => readRconSettings(dir),
    rconTimeoutMs,
    usage: (group) => readUsage(join(dir, "cgroup", group)),
    cpus: 4,
    now: () => world.now,
  });
  await server.look();
  await server.measureUsage();
  const { socketPath } = await serve(t, server);
  const errors: string[] = [];
  return {
    server,
    rcon,
    socketPath,
    errors,
    writeProperties,
    /** El server gastó tanto procesador desde el principio, en microsegundos. */
    usedCpu: (usec: number) => writeFileSync(join(group, "cpu.stat"), CPU_SAMPLE.replace(/^usage_usec \d+$/m, `usage_usec ${1_000_000_000 + usec}`)),
    group,
    /** Pasa el tiempo, cambia algo por fuera y el agente vuelve a mirar el servicio y lo que gasta. */
    look: async (elapsed: number, changes: { game?: GameStatus | null; service?: string } = {}) => {
      Object.assign(world, changes, { now: world.now + elapsed });
      await server.look();
      await server.measureUsage();
    },
    /** Le pregunta el TPS por RCON. Anota los errores, que main.ts mostraría. */
    measure: async () => {
      await server.measureTps().catch((error: Error) => void errors.push(error.message));
    },
    samples: async () => (await ask(socketPath, "metrics.recent")).data as { at: number; tps: number | null; memoryMb: number; cpuPercent: number; players: number }[],
  };
}

test("cada muestra trae el TPS de RCON, la memoria sin la caché y el procesador del total de la máquina", async (t) => {
  const { look, measure, usedCpu, samples, rcon } = await watchUsage(t);
  await measure();
  // Dos segundos con un procesador entero de los cuatro.
  usedCpu(2_000_000);
  await look(2 * S);
  assert.deepEqual(await samples(), [{ at: T0 + 2 * S, tps: 19.5, memoryMb: 2048, cpuPercent: 25, players: 2 }]);
  assert.deepEqual(rcon.commands, ["tps"]);
});

test("si se cayó y volvió entre dos miradas, el procesador empieza de cero: no hay muestra en vez de un número imposible", async (t) => {
  const { look, usedCpu, samples } = await watchUsage(t);
  usedCpu(-900_000_000);
  await look(2 * S);
  assert.deepEqual(await samples(), []);
  usedCpu(-898_000_000);
  await look(2 * S);
  assert.deepEqual((await samples()).map(({ cpuPercent }) => cpuPercent), [25]);
});

/** Mide el TPS y deja una muestra, como pasa a cada minuto. */
async function minute(watched: Awaited<ReturnType<typeof watchUsage>>) {
  await watched.measure();
  await watched.look(MIN);
  return (await watched.samples()).at(-1)!.tps;
}

test("entiende la respuesta de tps con sus códigos de color, y si no la entiende es sin datos", async (t) => {
  const watched = await watchUsage(t);
  for (const { reply, tps } of JSON.parse(readFileSync(new URL("samples/tps.json", import.meta.url), "utf8"))) {
    watched.rcon.answer = (_, send) => send(reply);
    assert.equal(await minute(watched), tps, JSON.stringify(reply));
  }
});

test("si RCON está apagado o no hay configuración, el TPS es sin datos y lo demás sigue", async (t) => {
  const watched = await watchUsage(t, { properties: "enable-rcon=false\nrcon.password=algo\n" });
  assert.equal(await minute(watched), null);
  assert.equal((await watched.samples()).at(-1)!.memoryMb, 2048);
  assert.equal(watched.rcon.connections, 0);
  watched.writeProperties("");
  assert.equal(await minute(watched), null);
  assert.deepEqual(watched.errors, []);
});

test("usa una sola conexión, que queda abierta", async (t) => {
  const watched = await watchUsage(t);
  for (let i = 0; i < 5; i++) assert.equal(await minute(watched), 19.5);
  assert.equal(watched.rcon.connections, 1);
  assert.equal(watched.rcon.commands.length, 5);
});

test("una respuesta que llega partida se arma entera", async (t) => {
  const watched = await watchUsage(t, {
    answer: (_, send, socket) => {
      const original = socket.write.bind(socket);
      // Se intercepta lo que manda el RCON de mentira para mandarlo en dos partes.
      socket.write = ((bytes: Buffer) => {
        original(bytes.subarray(0, 7));
        setTimeout(() => original(bytes.subarray(7)), 50);
        return true;
      }) as typeof socket.write;
      send(tpsReply("18.25"));
    },
  });
  assert.equal(await minute(watched), 18.25);
});

test("si RCON tarda demasiado es sin datos, y la próxima vez conecta de nuevo", async (t) => {
  let slow = true;
  const watched = await watchUsage(t, { rconTimeoutMs: 200, answer: (_, send) => setTimeout(() => send(tpsReply("19.5")), slow ? 400 : 0) });
  assert.equal(await minute(watched), null);
  assert.match(watched.errors[0]!, /a tiempo/);
  slow = false;
  assert.equal(await minute(watched), 19.5);
  assert.equal(watched.rcon.connections, 2);
});

test("un corte se recupera solo, sin reintentos constantes", async (t) => {
  const watched = await watchUsage(t);
  assert.equal(await minute(watched), 19.5);
  // Se corta: la próxima consulta falla, y la siguiente vuelve a conectar.
  watched.rcon.answer = (_, __, socket) => socket.destroy();
  assert.equal(await minute(watched), null);
  watched.rcon.answer = (_, send) => send(tpsReply("19.5"));
  assert.equal(await minute(watched), 19.5);

  // El server reinicia con otra clave, que no se arregla sola: espera cada vez más entre intentos.
  await watched.rcon.close();
  watched.rcon.password = "otra";
  await watched.rcon.reopen();
  const before = watched.rcon.connections;
  for (let i = 0; i < 30; i++) await minute(watched);
  assert.ok(watched.rcon.connections - before <= 5, `${watched.rcon.connections - before} intentos en media hora`);
  assert.ok(watched.errors.some((error) => /clave/.test(error)));
});

test("la clave no aparece en ningún mensaje de error ni sale del agente", async (t) => {
  const watched = await watchUsage(t, { rconTimeoutMs: 200 });
  const events: unknown[] = [];
  watched.server.subscribe((event) => events.push(event));
  for (const answer of [(() => {}) as Answer, ((_, __, socket) => socket.destroy()) as Answer]) {
    watched.rcon.answer = answer;
    await minute(watched);
  }
  watched.rcon.password = "otra";
  await minute(watched);
  await watched.rcon.close();
  await watched.look(10 * MIN);
  await minute(watched);
  assert.ok(watched.errors.length >= 3);
  const everything = JSON.stringify([watched.errors, events, await watched.samples(), (await ask(watched.socketPath, "server.status")).data]);
  assert.doesNotMatch(everything, new RegExp(PASSWORD));
});

test("cuando el server vuelve a arrancar, el TPS vuelve enseguida, y apagado ni lo intenta", async (t) => {
  const watched = await watchUsage(t);
  await watched.rcon.close();
  // RCON no está: los intentos se van espaciando.
  for (let i = 0; i < 20; i++) await minute(watched);
  const tries = watched.errors.length;
  assert.ok(tries <= 5, `${tries} intentos`);
  // Se cae, y mientras está apagado no se pregunta nada.
  const fell = { startedAt: T0 + 21 * MIN, activeAt: T0 - 60 * MIN, endedAt: T0 + 20 * MIN, offAt: T0 + 21 * MIN };
  await watched.look(MIN, { service: systemctlShow("esperando para volver", fell) + `ControlGroup=${GROUP}\n`, game: null });
  for (let i = 0; i < 3; i++) {
    await watched.measure();
    await watched.look(MIN);
  }
  assert.equal(watched.errors.length, tries);
  // Vuelve con RCON andando: al primer minuto ya hay TPS.
  await watched.rcon.reopen();
  await watched.look(MIN, { service: systemctlShow("volvió solo", { ...fell, activeAt: T0 + 25 * MIN }) + `ControlGroup=${GROUP}\n`, game: GAME });
  await watched.look(2 * S);
  assert.equal(await minute(watched), 19.5);
});

test("si no puede leer lo que gasta el servicio lo dice, y el estado sigue", async (t) => {
  const watched = await watchUsage(t);
  renameSync(join(watched.group, "memory.current"), join(watched.group, "aparte"));
  await watched.look(2 * S).catch(() => {});
  await assert.rejects(watched.server.measureUsage(), /memory\.current/);
  assert.equal((await ask(watched.socketPath, "server.status")).data.state, "running");
  assert.deepEqual(await watched.samples(), []);
  renameSync(join(watched.group, "aparte"), join(watched.group, "memory.current"));
  await watched.look(2 * S);
  await watched.look(2 * S);
  assert.equal((await watched.samples()).length, 1);
});
