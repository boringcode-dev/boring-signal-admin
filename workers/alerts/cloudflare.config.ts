import { bindings, defineConfig, triggers } from "cf/config";

// Standalone scheduled Worker for stalled-source alerting. Deployed separately
// from the admin Worker; see docs/RUNBOOK.md.
//
// `source_alert_state` lives in the admin database and is created by
// db/migrations/0004_source_alert_state.sql, applied with the root project's
// `npm run db:migrate:remote`.
export default defineConfig({
  worker: {
    name: "boring-signal-alerts",
    compatibilityDate: "2026-12-01",
    entrypoint: "src/index.ts",
    observability: {
      enabled: true,
    },
    triggers: [
      triggers.scheduled({
        schedule: "0 * * * *",
      }),
    ],
    env: {
      CLOUDFLARE_ACCOUNT_ID: bindings.text("b4bfdf5e220d6c0b22e39b54f8b59c96"),
      DB_SIGNAL: bindings.d1({
        name: "boring-signal",
        id: "085fdcd6-5e07-475c-979f-b89c7add0bc1",
      }),
      DB_ADMIN: bindings.d1({
        name: "boring-signal-admin",
        id: "0351fab6-5776-4454-b890-c9048e288ba7",
      }),

      // Secrets come from .dev.vars locally and from
      // `npx cf workers secrets update <NAME> --worker boring-signal-alerts`
      // in production:
      //   EMAIL_API_TOKEN         Cloudflare API token with Email Sending permission
      //   CF_ANALYTICS_API_TOKEN  Account Analytics: Read, for free-tier budget alerts
      EMAIL_API_TOKEN: bindings.secret(),
      CF_ANALYTICS_API_TOKEN: bindings.secret(),
    },
  },
});
