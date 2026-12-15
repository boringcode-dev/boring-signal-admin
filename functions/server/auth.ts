import { betterAuth } from "better-auth";
import { admin, emailOTP } from "better-auth/plugins";

import type { Bindings } from "./env";
import { sendOtpEmail } from "./email";

/**
 * Better Auth instance for one request. Workers cannot share a module-level
 * instance because the D1 binding only exists on the request's env, so the
 * app builds a fresh config per request (Better Auth's documented Workers
 * pattern).
 */
export function createAuth(env: Bindings, requestOrigin?: string) {
  return betterAuth({
    appName: "signal. Admin",
    database: env.DB_ADMIN,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    // Version previews are served from a *.workers.dev alias URL, so trust
    // the origin serving this request in addition to the configured URL.
    trustedOrigins: [env.BETTER_AUTH_URL, env.APP_URL, requestOrigin].filter(
      (origin): origin is string => Boolean(origin),
    ),
    advanced: {
      // Cloudflare sets this on every request; without it Better Auth falls
      // back to one shared rate-limit bucket for all clients.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    // IP rate limits are per path: the sign-in endpoints stay tight (the
    // login route also sits behind Turnstile and a per-email cooldown), while
    // session reads get headroom so the SPA's refetches never 429.
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/email-otp/send-verification-otp": { window: 60, max: 5 },
        "/sign-in/email-otp": { window: 60, max: 10 },
      },
    },
    plugins: [
      admin({
        defaultRole: "user",
        adminRoles: ["admin"],
      }),
      emailOTP({
        expiresIn: 600,
        otpLength: 6,
        disableSignUp: true,
        storeOTP: "hashed",
        rateLimit: { window: 60, max: 10 },
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type === "sign-in") {
            await sendOtpEmail(env, email, otp);
          }
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
