import { readFile, stat } from "node:fs/promises";

import { expect, test, type APIRequestContext } from "@playwright/test";

const SERVER_LOG = process.env.E2E_SERVER_LOG ?? "/tmp/bsa-e2e-server.log";
const SEEDED_EMAIL = process.env.ADMIN_SEED_EMAIL ?? "phatpham9@gmail.com";

const DEV_CODE_MARKER = '{"event":"otp_dev_code"';

/** Byte length of the log, so a poll only reads lines written after this run. */
async function logByteLength(): Promise<number> {
  try {
    return (await stat(SERVER_LOG)).size;
  } catch {
    return 0;
  }
}

/** Extract the first dev sign-in code in `content`, tolerating a log prefix. */
function extractOtp(content: string): string | undefined {
  for (const line of content.split(/\r?\n/)) {
    const start = line.indexOf(DEV_CODE_MARKER);
    if (start === -1) continue;
    const end = line.lastIndexOf("}");
    if (end < start) continue;
    try {
      const parsed = JSON.parse(line.slice(start, end + 1)) as {
        otp?: unknown;
      };
      if (typeof parsed.otp === "string") return parsed.otp;
    } catch {
      // The line may still be mid-write; the next poll will see it whole.
    }
  }
  return undefined;
}

async function waitForOtp(offset: number, timeoutMs = 30_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let chunk = "";
    try {
      const buffer = await readFile(SERVER_LOG);
      chunk = buffer.subarray(offset).toString("utf8");
    } catch {
      // The log file has not been created yet.
    }
    const otp = extractOtp(chunk);
    if (otp) return otp;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `no sign-in code appeared in ${SERVER_LOG} within ${timeoutMs}ms`,
  );
}

async function waitForServer(
  request: APIRequestContext,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await request.get("/login");
      if (response.ok()) return;
    } catch {
      // Connection refused until the preview server is listening.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("the preview server did not answer /login");
}

test.beforeEach(async ({ request }) => {
  await waitForServer(request);
});

test("redirects an unauthenticated visit to /login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("Email")).toBeVisible();
});

test("signs in with the seeded admin and renders the dashboard", async ({
  page,
}) => {
  // Only read log lines written after this test starts: an earlier run may
  // have captured its own sign-in code.
  const logOffset = await logByteLength();

  await page.goto("/login");
  await page.getByLabel("Email").fill(SEEDED_EMAIL);
  await page.getByRole("button", { name: "Send sign-in code" }).click();

  const codeInput = page.getByLabel("Sign-in code");
  await expect(codeInput).toBeVisible();

  const otp = await waitForOtp(logOffset);
  await codeInput.fill(otp);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(
    page.locator("main").getByText("Items", { exact: true }),
  ).toBeVisible();
});
