// Levanta el agente simulado y el panel compilado juntos. Se corta con Ctrl+C.
//   --lan  deja abrirla desde otro equipo de la red
//   --dev  usa el panel sin compilar, que se recarga al cambiar el código
import { parseArgs } from "node:util";
import { runDemo } from "./run-demo.ts";

const { values: options } = parseArgs({ options: { lan: { type: "boolean" }, dev: { type: "boolean" } } });
if (options.lan && options.dev) {
  // Sin compilar, Astro entrega cualquier archivo del proyecto a quien se lo pida.
  console.error("--dev es solo para esta máquina: no se puede usar con --lan.");
  process.exit(1);
}
runDemo({ AGENT_MODE: "simulated", AGENT_READ_ONLY: "false" }, options);
console.log("Para ver qué muestra el panel cuando algo sale mal, escribí acá: simular caida, simular arranque fallido o simular apagado trabado.");
