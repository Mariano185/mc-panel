import node from "@astrojs/node";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone", bodySizeLimit: 64 * 1024 }),
  integrations: [react()],
  // El control de origen lo hace src/middleware.ts, que sabe con qué nombre se abrió el panel.
  security: {
    checkOrigin: false,
    // Solo anda lo que sale del panel. Astro suma la suma de verificación de lo poco que él mismo escribe adentro de la página.
    csp: {
      directives: ["default-src 'none'", "connect-src 'self'", "font-src 'self'", "img-src 'self'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"],
      scriptDirective: { resources: ["'self'"] },
      styleDirective: { resources: ["'self'"] },
    },
  },
  // Solo esta máquina. Abrirlo a la red es una decisión aparte.
  server: { host: "127.0.0.1", port: 4321 },
  // Todo en archivos: así la política de contenido no tiene que admitir nada más que lo que escribe Astro.
  build: { inlineStylesheets: "never" },
  vite: {
    plugins: [tailwindcss()],
    build: { assetsInlineLimit: 0 },
    // El panel compilado lleva adentro sus dependencias: donde se instala no hace falta npm ni node_modules.
    // Solo al compilar: con `astro dev` tienen que quedar afuera.
    ...(process.argv.includes("build") && { ssr: { noExternal: true } }),
  },
});
