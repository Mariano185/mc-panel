declare namespace App {
  interface Locals {
    /** Cuándo vence la sesión, en milisegundos. null si no hay una válida. */
    sessionExpiresAt: number | null;
  }
}
