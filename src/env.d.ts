declare namespace App {
  interface Locals {
    /** La IP de quien hace el pedido, aunque haya un proxy en el medio. */
    visitorIp: string;
    /** Quién entró. null si no entró nadie. */
    session: import("./lib/session.ts").Session | null;
    /** El server de la dirección. Está solo en sus pantallas y en sus pedidos. */
    server: import("./lib/servers.ts").Server | null;
  }
}
