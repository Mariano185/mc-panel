// Pide la contraseña del panel sin mostrarla y devuelve la línea para el .env.
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { hashPassword } from "../src/lib/password.ts";

// readline repite en la salida lo que se escribe: le damos una que no muestra nada.
const hidden = new Writable({ write: (_chunk, _encoding, done) => done() });
const input = createInterface({ input: process.stdin, output: hidden, terminal: process.stdin.isTTY });
input.once("SIGINT", () => process.exit(130));

process.stderr.write("Contraseña para el panel (no se ve mientras la escribís): ");
const password = await input.question("");
input.close();
process.stderr.write("\n");

if (password === "") {
  console.error("La contraseña no puede estar vacía.");
  process.exit(1);
}
// Cuando la lee un programa no hay nada que copiar.
if (process.stdout.isTTY) console.error("Copiá esta línea en el archivo .env:");
console.log(`PANEL_PASSWORD_HASH=${await hashPassword(password)}`);
