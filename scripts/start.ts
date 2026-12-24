// Levanta el panel compilado. Sin una contraseña configurada no arranca.
import { configuredPasswordHash } from "../src/lib/password.ts";

try {
  configuredPasswordHash();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
await import(new URL("../dist/server/entry.mjs", import.meta.url).href);
