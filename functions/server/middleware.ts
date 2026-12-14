import type { MiddlewareHandler } from "hono";

import { createAuth } from "./auth";
import type { AppEnv } from "./env";

/**
 * Session + role gate for every API route except /api/auth/*. The SPA's
 * route guard is a convenience; this is the security boundary, so a missing,
 * expired, or non-admin session is rejected here regardless of the client.
 */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  let user: {
    id: string;
    email: string;
    name: string;
    role?: string | null;
  } | null = null;
  try {
    const auth = createAuth(c.env, new URL(c.req.url).origin);
    const result = await auth.api.getSession({
      headers: c.req.raw.headers,
    });
    user = result?.user ?? null;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "session_lookup_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  if (!user) {
    return c.json(
      { type: "about:blank", title: "Unauthorized", status: 401 },
      401,
    );
  }
  if (user.role !== "admin") {
    return c.json(
      { type: "about:blank", title: "Forbidden", status: 403 },
      403,
    );
  }

  c.set("session", {
    id: user.id,
    email: user.email,
    name: user.name,
    role: "admin",
  });
  await next();
};
