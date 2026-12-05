import { defineConfig, devices } from "@playwright/test";

/**
 * E2E runs against a server started by the caller (the workflow, or a local
 * `npm run preview`). There is deliberately no `webServer` block: the workflow
 * redirects the server's stdout to a log file the test reads to recover the
 * development one-time code.
 */
export default defineConfig({
  testDir: "tests/e2e",
  // One worker: the suite drives a single local server and one magic-link
  // cooldown. Retries are off because a retry would be rate-limited by the
  // per-email cooldown and could never obtain a second link.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"], ["html", { open: "never" }]],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://localhost:8788",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
