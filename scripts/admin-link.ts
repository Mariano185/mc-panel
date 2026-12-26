// Da un enlace de un solo uso para crear la cuenta de admin. Lo tiene que correr quien pueda escribir en la base de cuentas.
//   --if-missing  no hace nada si ya hay un admin
import { parseArgs } from "node:util";
import { hasAdmin } from "../src/lib/accounts.ts";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { ADMIN_LINK_HOURS, createAdminLink } from "../src/lib/links.ts";

const { values: options } = parseArgs({ options: { "if-missing": { type: "boolean" } } });
try {
  const db = openAccounts();
  if (options["if-missing"] && hasAdmin(db)) process.exit();
  const path = createAdminLink(db);
  db.close();
  const { HOST = "127.0.0.1", PORT = "4321" } = process.env;
  console.error(`Abrí este enlace para crear la cuenta de admin. Sirve una sola vez y vence en ${ADMIN_LINK_HOURS} horas:`);
  console.log(`http://${HOST}:${PORT}${path}`);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
