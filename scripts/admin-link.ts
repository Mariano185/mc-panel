// Da un enlace de un solo uso para crear la cuenta de admin o, si ya está, para cambiarle la contraseña. Lo tiene que correr quien pueda escribir en la base de cuentas.
//   --if-missing  no hace nada si ya hay un admin
import { parseArgs } from "node:util";
import { accountName, findAdmin } from "../src/lib/accounts.ts";
import { openAccounts } from "../src/lib/accounts-db.ts";
import { createAdminLink, createPasswordLink, LINK_HOURS } from "../src/lib/links.ts";
import { publicOrigin } from "../src/lib/public-url.ts";

const { values: options } = parseArgs({ options: { "if-missing": { type: "boolean" } } });
try {
  const db = openAccounts();
  const admin = findAdmin(db);
  if (options["if-missing"] && admin !== undefined) process.exit();
  const [path, purpose] = admin === undefined
    ? [createAdminLink(db), "crear la cuenta de admin"]
    : [createPasswordLink(db, admin), `ponerle otra contraseña a ${accountName(db, admin)}, la cuenta de admin`];
  db.close();
  const { HOST = "127.0.0.1", PORT = "4321" } = process.env;
  console.error(`Abrí este enlace para ${purpose}. Sirve una sola vez y vence en ${LINK_HOURS} horas:`);
  console.log(`${publicOrigin() ?? `http://${HOST}:${PORT}`}${path}`);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
