// Levanta el panel compilado. Sin la base de cuentas no arranca.
import { openAccounts } from "../src/lib/accounts-db.ts";

try {
  openAccounts().close();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
await import(new URL("../dist/server/entry.mjs", import.meta.url).href);
