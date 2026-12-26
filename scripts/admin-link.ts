// Da un enlace de un solo uso para crear la cuenta de admin. Lo tiene que correr quien pueda escribir en la base de cuentas.
import { openAccounts } from "../src/lib/accounts-db.ts";
import { ADMIN_LINK_HOURS, createAdminLink } from "../src/lib/links.ts";

try {
  const db = openAccounts();
  const path = createAdminLink(db);
  db.close();
  const { HOST = "127.0.0.1", PORT = "4321" } = process.env;
  console.error(`Abrí este enlace para crear la cuenta de admin. Sirve una sola vez y vence en ${ADMIN_LINK_HOURS} horas:`);
  console.log(`http://${HOST}:${PORT}${path}`);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
