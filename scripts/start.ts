// Levanta el panel compilado. Sin la base de cuentas, o con la configuración mal escrita, no arranca.
import { openAccounts } from "../src/lib/accounts-db.ts";
import { publicOrigin } from "../src/lib/public-url.ts";
import { cutSlowReaders } from "../src/lib/slow-readers.ts";

try {
  publicOrigin();
  openAccounts().close();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
cutSlowReaders();
await import(new URL("../dist/server/entry.mjs", import.meta.url).href);
