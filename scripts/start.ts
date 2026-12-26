// Levanta el panel compilado. Sin una contraseña configurada, o sin la base de cuentas, no arranca.
import { openAccounts } from "../src/lib/accounts-db.ts";
import { configuredPasswordHash } from "../src/lib/password.ts";

try {
  configuredPasswordHash();
  openAccounts().close();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
await import(new URL("../dist/server/entry.mjs", import.meta.url).href);
