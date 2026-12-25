import assert from "node:assert/strict";
import type { Socket } from "node:net";
import { test } from "node:test";
import { answerWell, startFakeGame, statusPacket, statusText } from "../test/fake-game.ts";
import { askGame } from "./game-status.ts";

test("lee la versión y los jugadores de la consulta de estado", async (t) => {
  const game = await startFakeGame(t, answerWell({ online: 3, max: 60 }));
  assert.deepEqual(await askGame(game.port), { version: "Paper 26.4", playersOnline: 3, maxPlayers: 60, names: ["MateAmargo"] });
  assert.deepEqual(game.unexpected, []);
});

test("de los nombres que da el juego quedan solo los que pueden ser de un jugador", async (t) => {
  const game = await startFakeGame(t, () => {});
  const namesOf = async (online: number, sample: unknown) => {
    game.answer = answerWell({ online, sample });
    return (await askGame(game.port))!.names;
  };
  const named = (...names: unknown[]) => names.map((name) => ({ name, id: "0" }));
  assert.deepEqual(await namesOf(3, named("MateAmargo", ".Lunita22")), ["MateAmargo", ".Lunita22"]);
  // El que pide no figurar viene como anónimo, y un plugin puede mandar cualquier cosa.
  assert.deepEqual(await namesOf(9, [...named("Anonymous Player", "§aHola", "", 7, "mateamargo", "MateAmargo", "x".repeat(17), "ElZorro"), null, "Lunita22", {}, []]), ["MateAmargo", "ElZorro"]);
  for (const nothing of [null, [], {}, "MateAmargo", 7]) assert.deepEqual(await namesOf(2, nothing), [], JSON.stringify(nothing));
  // Más nombres que conectados no pueden ser los conectados. Y nadie necesita miles.
  assert.deepEqual(await namesOf(1, named("Bienvenidos", "al_server")), []);
  assert.equal((await namesOf(5000, named(...Array.from({ length: 5000 }, (_, i) => `J_${i}`)))).length, 100);
});

test("una respuesta en pedazos, o con algo más atrás, también vale", async (t) => {
  const packet = statusPacket(statusText());
  const game = await startFakeGame(t, async (socket) => {
    for (const piece of [packet.subarray(0, 1), packet.subarray(1, 2), packet.subarray(2, 700), packet.subarray(700)]) {
      socket.write(piece);
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  });
  assert.equal((await askGame(game.port))?.playersOnline, 2);
  game.answer = (socket) => socket.end(Buffer.concat([packet, Buffer.from("algo más")]));
  assert.equal((await askGame(game.port))?.playersOnline, 2);
});

test("una respuesta rara, cortada o enorme es como si no contestara", async (t) => {
  const good = statusPacket(statusText());
  const json = (value: unknown) => statusPacket(JSON.stringify(value));
  const version = { name: "Paper 26.4" };
  const strange: Record<string, Buffer> = {
    "se corta sin decir nada": Buffer.alloc(0),
    "se corta por la mitad": good.subarray(0, 500),
    "no es Minecraft": Buffer.from("HTTP/1.1 400 Bad Request\r\n\r\n"),
    "el largo no termina nunca": Buffer.alloc(20, 0xff),
    "el largo es cero": Buffer.from([0]),
    "dice medir un giga": Buffer.concat([Buffer.from([0x80, 0x80, 0x80, 0x80, 0x04]), good]),
    "es otro paquete": Buffer.from([2, 1, 0]),
    "el texto dice ser más largo que el paquete": Buffer.from([3, 0, 50, 0x7b]),
    "el texto no es JSON": statusPacket("{hola"),
    "el texto es null": json(null),
    "falta la versión": json({ players: { online: 1, max: 2 } }),
    "faltan los jugadores": json({ version }),
    "los jugadores no son números": json({ version, players: { online: "1", max: 2 } }),
    "hay jugadores negativos": json({ version, players: { online: -1, max: 2 } }),
    "la versión no es un texto": json({ version: { name: 26 }, players: { online: 1, max: 2 } }),
  };
  const game = await startFakeGame(t, () => {});
  for (const [name, reply] of Object.entries(strange)) {
    game.answer = (socket) => socket.end(reply);
    assert.equal(await askGame(game.port), null, name);
  }
  game.answer = answerWell();
  assert.equal((await askGame(game.port))?.playersOnline, 2);
});

test("no se queda esperando a uno que no contesta, que tarda o que no termina nunca", async (t) => {
  const drip = (socket: Socket) => {
    socket.write(Buffer.from([0xff, 0xff, 0x03]));
    const timer = setInterval(() => socket.write("x"), 5);
    socket.on("close", () => clearInterval(timer));
  };
  const late = (socket: Socket) => void setTimeout(() => answerWell()(socket), 400);
  for (const answer of [() => {}, late, drip]) {
    const game = await startFakeGame(t, answer);
    assert.equal(await askGame(game.port, 150), null);
  }
});

test("si no hay nadie escuchando, no contesta", async (t) => {
  const game = await startFakeGame(t, () => {});
  await game.close();
  assert.equal(await askGame(game.port), null);
});

test("la versión se puede mostrar tal cual: sin colores, sin saltos y corta", async (t) => {
  const game = await startFakeGame(t, answerWell({ name: `§aPaper\n§l26.4\u0007 ${"x".repeat(5000)}` }));
  const { version } = (await askGame(game.port))!;
  assert.match(version, /^Paper 26\.4 x+$/);
  assert.ok(version.length <= 40);
});
