import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// Build identifier baked into the shell and compared against the live
// index.html to detect a new deploy. GitHub Actions always exports GITHUB_SHA;
// local builds fall back to "dev", which the served shell also reports.
const appVersion =
  process.env.GITHUB_SHA?.trim().slice(0, 12) ||
  process.env.CF_PAGES_COMMIT_SHA?.trim().slice(0, 12) ||
  "dev";

export default defineConfig({
  plugins: [tailwindcss(), reactRouter()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  resolve: {
    tsconfigPaths: true,
  },
});
