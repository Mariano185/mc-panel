import node from "@astrojs/node";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone", bodySizeLimit: 64 * 1024 }),
  integrations: [react()],
  // El control de origen lo hace src/middleware.ts, que sabe con qué nombre se abrió el panel.
  security: { checkOrigin: false },
  // Solo esta máquina. Abrirlo a la red es una decisión aparte.
  server: { host: "127.0.0.1", port: 4321 },
  vite: {
    plugins: [tailwindcss()],
    // El panel compilado lleva adentro sus dependencias: donde se instala no hace falta npm ni node_modules.
    // Solo al compilar: con `astro dev` tienen que quedar afuera.
    ...(process.argv.includes("build") && { ssr: { noExternal: true } }),
  },
});
