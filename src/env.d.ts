declare namespace App {
  interface Locals {
    /** Quién entró. null si no entró nadie. */
    session: import("./lib/session.ts").Session | null;
  }
}
