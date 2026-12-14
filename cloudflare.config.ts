import { bindings, defineConfig } from "cf/config";

// Build metadata is baked into the Worker at build/upload time. Values are
// empty outside a workflow build so the System page shows "not reported".
const buildInfo = {
  commitSha: process.env.APP_COMMIT_SHA ?? "",
  branch: process.env.APP_BRANCH ?? "",
  url: process.env.APP_URL ?? "",
  builtAt: process.env.APP_BUILD_TIME ?? "",
};

export default defineConfig(({ mode }) => {
  // `npm run preview` runs the Worker dev server in development mode so local
  // previews use localhost auth and skip Turnstile/email like Pages previews.
  const local = mode === "development";
  return {
    worker: {
      name: "boring-signal-admin",
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat"],
      entrypoint: "workers/app.ts",
      // Explicit (not relying on the workers.dev-matching default) so version
      // preview uploads (.github/workflows/preview-cloudflare.yml,
      // `cf workers versions create --preview-alias`) always get a reachable
      // *.workers.dev URL.
      previewUrls: true,
      observability: {
        enabled: true,
      },
      // The SPA build (build/client) is packaged as static assets by the Vite
      // plugin. Unmatched paths serve index.html so client-side routing works;
      // /api/* always runs the Worker first and never falls through to assets.
      assets: {
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api", "/api/*"],
      },
      env: {
        // Deployment metadata (set by the build workflows).
        APP_COMMIT_SHA: bindings.text(buildInfo.commitSha),
        APP_BRANCH: bindings.text(buildInfo.branch),
        APP_URL: bindings.text(buildInfo.url),
        APP_BUILD_TIME: bindings.text(buildInfo.builtAt),
        BETTER_AUTH_URL: bindings.text(
          local
            ? (process.env.BETTER_AUTH_URL ?? "http://localhost:8788")
            : (process.env.BETTER_AUTH_URL ??
                "https://admin.signal.boringcode.dev"),
        ),
        // Local runs skip Turnstile and log the sign-in code instead of
        // sending email (see functions/server/routes/auth.ts and email.ts).
        ENVIRONMENT: bindings.text(
          local
            ? (process.env.ENVIRONMENT ?? "development")
            : (process.env.ENVIRONMENT ?? ""),
        ),
        ADMIN_SEED_EMAIL: bindings.text("phatpham9@gmail.com"),
        CLOUDFLARE_ACCOUNT_ID: bindings.text(
          "b4bfdf5e220d6c0b22e39b54f8b59c96",
        ),
        // boring-signal origin for the explicit preview-fetch proxy. Cache
        // hits are read from the shared zone cache and never reach signal;
        // only a click does.
        SIGNAL_ORIGIN: bindings.text("https://signal.boringcode.dev"),

        // Admin-owned D1: auth tables (user / session / account / verification)
        // and the magic-link cooldown. Created 2026-12-03.
        DB_ADMIN: bindings.d1({
          name: "boring-signal-admin",
          id: "0351fab6-5776-4454-b890-c9048e288ba7",
        }),
        // boring-signal's D1, bound directly. Reads cover the whole schema;
        // writes are confined to feed management (feeds / feed_icons / items /
        // sync_state / refresh_locks) by the repository layer and its tests.
        DB_SIGNAL: bindings.d1({
          name: "boring-signal",
          id: "085fdcd6-5e07-475c-979f-b89c7add0bc1",
        }),
        // Producer-only: the admin enqueues version-1 refresh messages and
        // never consumes, acks, or dead-letters boring-signal's work.
        REFRESH_QUEUE: bindings.queue({
          name: "boring-signal-refresh",
        }),

        // Secrets come from .dev.vars locally and from
        // `npx cf workers secrets update <NAME> --worker boring-signal-admin`
        // in production:
        //   BETTER_AUTH_SECRET   random 32+ byte string
        //   EMAIL_API_TOKEN      Cloudflare API token with Email Sending permission
        //   TURNSTILE_SECRET_KEY  Turnstile secret key
        // CF_ANALYTICS_API_TOKEN is optional (Account Analytics: Read for
        // /system). It is intentionally not declared as a required secret:
        // set it with `cf workers secrets update` after the first deploy; cf
        // preserves existing secrets across later deploys.
        BETTER_AUTH_SECRET: bindings.secret(),
        EMAIL_API_TOKEN: bindings.secret(),
        TURNSTILE_SECRET_KEY: bindings.secret(),
      },
    },
  };
});
