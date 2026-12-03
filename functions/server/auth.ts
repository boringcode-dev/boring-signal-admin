import { betterAuth } from "better-auth";
import { admin, magicLink } from "better-auth/plugins";

import type { Bindings } from "./env";
import { sendMagicLinkEmail } from "./email";

/**
 * Better Auth instance for one request. Workers cannot share a module-level
 * instance because the D1 binding only exists on the request's env, so the
 * app builds a fresh config per request (Better Auth's documented Workers
 * pattern).
 */
export function createAuth(env: Bindings) {
  return betterAuth({
    appName: "Boring Signal Admin",
    database: env.DB_ADMIN,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    trustedOrigins: [env.BETTER_AUTH_URL, env.CF_PAGES_URL].filter(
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
    // IP rate limits are per path: the magic-link endpoints stay tight (the
    // login route also sits behind Turnstile and a per-email cooldown), while
    // session reads get headroom so the SPA's refetches never 429.
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/magic-link": { window: 60, max: 5 },
        "/magic-link/verify": { window: 60, max: 10 },
      },
    },
    plugins: [
      admin({
        defaultRole: "user",
        adminRoles: ["admin"],
      }),
      magicLink({
        expiresIn: 600,
        disableSignUp: true,
        storeToken: "hashed",
        sendMagicLink: async ({ email, url }) => {
          await sendMagicLinkEmail(env, email, url);
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
