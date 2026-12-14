import { Hono } from "hono";
import { z } from "zod";

import { createAuth } from "../auth";
import { isCoolingDown, startCooldown } from "../cooldown";
import type { AppEnv } from "../env";
import { parseBody } from "../http";
import { verifyTurnstile } from "../turnstile";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  turnstileToken: z.string().max(2048).optional(),
});

/**
 * Requests a one-time sign-in code. The response is always the same generic
 * success, whether or not the address belongs to a seeded admin, so the form
 * cannot be used to enumerate the allowlist.
 */
const genericOk = { ok: true } as const;

export const authRoutes = new Hono<AppEnv>();

// Everything under /api/auth is Better Auth's own handler (sign-out,
// get-session, the magic-link verify redirect, and so on).
authRoutes.all("/auth/*", (c) =>
  createAuth(c.env, new URL(c.req.url).origin).handler(c.req.raw),
);

authRoutes.post("/login", async (c) => {
  const { email, turnstileToken } = await parseBody(c, loginSchema);

  // Local development and PR previews have no Turnstile keys; production
  // fails closed.
  const isPreview = (c.env.APP_BRANCH ?? "").startsWith("pr-");
  const bypassTurnstile =
    (c.env.ENVIRONMENT === "development" || isPreview) &&
    !c.env.TURNSTILE_SECRET_KEY;
  if (!bypassTurnstile) {
    const valid = await verifyTurnstile(
      c.env.TURNSTILE_SECRET_KEY,
      turnstileToken ?? "",
      c.req.header("cf-connecting-ip") ?? null,
    );
    if (!valid) return c.json(genericOk, 200);
  }

  try {
    const known = await c.env.DB_ADMIN.prepare(
      `SELECT id FROM "user" WHERE lower(email) = lower(?) LIMIT 1`,
    )
      .bind(email)
      .first<{ id: string }>();

    if (!known) return c.json(genericOk, 200);
    if (await isCoolingDown(c.env.DB_ADMIN, email)) {
      return c.json(genericOk, 200);
    }

    await createAuth(c.env, new URL(c.req.url).origin).api.sendVerificationOTP({
      body: { email, type: "sign-in" },
      headers: c.req.raw.headers,
    });
    await startCooldown(c.env.DB_ADMIN, email);
  } catch (error) {
    // Never surface transport or lookup failures: the caller still gets the
    // generic response, and the operator sees the real error in logs.
    console.error(
      JSON.stringify({
        event: "login_code_request_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  return c.json(genericOk, 200);
});
