import assert from "node:assert/strict";
import { test } from "node:test";
import type { Player } from "../agent/minecraft-server.ts";
import {
  addProblem, enableSummary, lastNameWarning, mayReturn, outsiders, outsidersWarning, removeConsequence, whyNoWhitelistChanges,
} from "../src/lib/whitelist.ts";

const player = (name: string, status: Player["status"]): Player => ({
  name, status, since: 0, ipKnown: false, ipBan: null, playedMinutes: 0, deaths: 0, walkedMeters: 0, mobKills: 0,
});
const PLAYERS = [player("MateAmargo", "online"), player("Lunita22", "online"), player("ElZorro", "online"), player("Cactus_7", "offline"), player("RompeTodo99", "banned")];

test("un nombre inválido o repetido se rechaza antes de mandarlo, y dice por qué", () => {
  const names = ["MateAmargo", "Nuevo_22"];
  const rejected: [string, string][] = [
    ["", "Escribí un nombre."],
    ["   ", "Escribí un nombre."],
    ["@a", "Un nombre solo lleva letras sin tilde, números y guiones bajos (_), sin espacios."],
    ["Mate Amargo", "Un nombre solo lleva letras sin tilde, números y guiones bajos (_), sin espacios."],
    ["Ñandú", "Un nombre solo lleva letras sin tilde, números y guiones bajos (_), sin espacios."],
    ["Mate;stop", "Un nombre solo lleva letras sin tilde, números y guiones bajos (_), sin espacios."],
    ["x".repeat(17), "El nombre es demasiado largo: puede tener hasta 16 caracteres y tiene 17."],
    ["mateamargo", "MateAmargo ya está en la lista blanca."],
    [" Nuevo_22 ", "Nuevo_22 ya está en la lista blanca."],
  ];
  for (const [text, problem] of rejected) assert.equal(addProblem(text, names), problem, JSON.stringify(text));
  // Los espacios de las puntas no cuentan, y sirve aunque nunca haya jugado.
  for (const text of ["Lunita22", " Cactus_7 ", "Alguien_Nuevo", "x".repeat(16)]) assert.equal(addProblem(text, names), null, text);
});

test("los que juegan sin figurar en la lista no se echan, y el aviso dice que al salir no vuelven", () => {
  assert.deepEqual(outsiders(PLAYERS, ["lunita22", "Cactus_7"]), ["MateAmargo", "ElZorro"]);
  assert.equal(outsidersWarning([]), null);
  assert.equal(outsidersWarning(["ElZorro"]), "ElZorro está jugando y no figura en la lista: no se lo echa, pero si sale no va a poder volver a entrar.");
  assert.equal(
    outsidersWarning(["MateAmargo", "Lunita22", "ElZorro"]),
    "MateAmargo, Lunita22 y ElZorro están jugando y no figuran en la lista: no se los echa, pero si salen no van a poder volver a entrar.",
  );
});

test("prenderla dice cuántos nombres tiene, y si está vacía avisa que no entra nadie", () => {
  assert.equal(enableSummary([]), "La lista está vacía: si la prendés, no va a poder entrar nadie.");
  assert.equal(enableSummary(["MateAmargo"]), "Tiene 1 nombre: solo ese jugador va a poder entrar.");
  assert.equal(enableSummary(["MateAmargo", "Nuevo_22"]), "Tiene 2 nombres: solo esos jugadores van a poder entrar.");
});

test("sacar a alguien dice qué le pasa", () => {
  const [online, offline, banned] = [player("ElZorro", "online"), player("Cactus_7", "offline"), player("RompeTodo99", "banned")];
  const ipBanned = { ...offline, ipBan: "other" as const };
  assert.equal(removeConsequence({ enabled: true, player: online }), "Está jugando: no se lo echa, pero si sale no va a poder volver a entrar.");
  for (const who of [offline, banned, undefined]) {
    assert.equal(removeConsequence({ enabled: true, player: who }), "No va a poder entrar mientras la lista blanca esté prendida.", who?.name);
  }
  // Nunca jugó, o no tiene nada que le impida entrar.
  for (const who of [online, offline, undefined]) {
    assert.equal(removeConsequence({ enabled: false, player: who }), "Mientras la lista blanca esté apagada, puede entrar igual.", who?.name);
  }
  assert.equal(removeConsequence({ enabled: false, player: banned }), "Mientras la lista blanca esté apagada, esto no le cambia nada: igual no puede entrar, porque está baneado.");
  assert.equal(removeConsequence({ enabled: false, player: ipBanned }), "Mientras la lista blanca esté apagada, esto no le cambia nada: igual no puede entrar, porque su IP está baneada.");
});

test("prendida, si se saca el último nombre avisa que no va a poder entrar nadie", () => {
  assert.equal(lastNameWarning({ enabled: true, names: ["MateAmargo"] }), "Es el último nombre de la lista: si lo sacás, no va a poder entrar nadie.");
  assert.equal(lastNameWarning({ enabled: true, names: ["MateAmargo", "Nuevo_22"] }), null);
  assert.equal(lastNameWarning({ enabled: false, names: ["MateAmargo"] }), null);
});

test("al echar a alguien, puede volver a entrar si la lista blanca está apagada o si figura en ella", () => {
  assert.equal(mayReturn(null, "ElZorro"), true);
  assert.equal(mayReturn({ enabled: false, names: [] }, "ElZorro"), true);
  assert.equal(mayReturn({ enabled: true, names: ["elzorro"] }, "ElZorro"), true);
  assert.equal(mayReturn({ enabled: true, names: ["MateAmargo"] }, "ElZorro"), false);
});

test("la lista blanca se cambia por la consola del server: si no está prendido, dice por qué", () => {
  assert.equal(whyNoWhitelistChanges({ state: "running" }), null);
  assert.equal(whyNoWhitelistChanges({ state: "stopped" }), "El server está apagado. Prendelo desde el Inicio para cambiar la lista blanca.");
  assert.equal(whyNoWhitelistChanges({ state: "starting" }), "El server todavía está prendiendo. Cuando termine, vas a poder cambiar la lista blanca.");
  assert.equal(whyNoWhitelistChanges({ state: "stopping" }), "El server está guardando el mundo: ahora no se puede cambiar la lista blanca.");
  assert.equal(whyNoWhitelistChanges({ state: "problem" }), "El server tiene problemas y no está prendido: ahora no se puede cambiar la lista blanca.");
});
