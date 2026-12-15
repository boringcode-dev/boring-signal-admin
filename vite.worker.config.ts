import { fileURLToPath } from "node:url";

import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// Second Vite config: builds the API Worker and packages the already-built
// React Router SPA (build/client) as its static assets. React Router SPA mode
// is not supported by the Cloudflare Vite plugin, so the SPA is built first by
// `react-router build` and copied in as the public directory.
export default defineConfig({
  plugins: [
    cloudflare({
      persistState: { path: ".cloudflare/state" },
    }),
  ],
  publicDir: "build/client",
  resolve: {
    alias: {
      "@shared": fileURLToPath(new URL("./shared", import.meta.url)),
    },
  },
  build: {
    minify: true,
  },
  server: {
    port: 8788,
    strictPort: true,
  },
});
