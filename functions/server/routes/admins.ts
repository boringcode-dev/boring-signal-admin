// Admin and session management. Mounted behind requireAdmin, so every
// request runs with an authenticated admin session.
//
// Invites insert directly (idempotent on email, see d1-admins.ts). Role, ban,
// and session mutations use Better Auth's admin-plugin API so the plugin's
// own permission checks and invariants (for example, no self-ban) still
// apply; the SPA never sees a session token.

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import type {
  AdminSessionDto,
  AdminSessionListResponse,
  InviteAdminResponse,
  RevokeAllSessionsResponse,
  UpdateAdminResponse,
} from "@shared/admins";
import { inviteAdminSchema, updateAdminSchema } from "@shared/admins";

import { auditActor, recordAudit } from "../audit";
import { createAuth } from "../auth";
import {
  d1InviteStore,
  getAdminById,
  inviteAdmin,
  listAdmins,
} from "../d1-admins";
import type { AppEnv } from "../env";
import { parseBody, problemResponse } from "../http";

export const adminsRoutes = new Hono<AppEnv>();

adminsRoutes.get("/admins", async (c) => {
  const admins = await listAdmins(c.env.DB_ADMIN, new Date().toISOString());
  return c.json({ admins });
});

adminsRoutes.post("/admins", async (c) => {
  const input = await parseBody(c, inviteAdminSchema);
  const outcome = await inviteAdmin(
    d1InviteStore(c.env.DB_ADMIN),
    input,
    new Date().toISOString(),
  );

  if (outcome.created) {
    await recordAudit(c.env.DB_ADMIN, {
      ...auditActor(c),
      action: "admin.invite",
      target: `user:${outcome.admin.id}`,
      after: { email: outcome.admin.email, role: outcome.admin.role },
    });
  }

  const body: InviteAdminResponse = outcome;
  return c.json(body, outcome.created ? 201 : 200);
});

adminsRoutes.patch("/admins/:id", async (c) => {
  const id = c.req.param("id");
  const input = await parseBody(c, updateAdminSchema);
  const session = c.get("session");
  if (!session) {
    throw new Error("admin mutation requires an authenticated session");
  }

  // Better Auth rejects banning yourself; demoting yourself is equally a
  // lockout, so both are refused here before any API call.
  if (id === session.id) {
    if (input.role === "user") {
      return problemResponse(
        c,
        400,
        "Bad Request",
        "you cannot remove your own admin role",
      );
    }
    if (input.banned === true) {
      return problemResponse(c, 400, "Bad Request", "you cannot ban yourself");
    }
  }

  const now = new Date().toISOString();
  const before = await getAdminById(c.env.DB_ADMIN, id, now);
  if (!before) {
    return problemResponse(c, 404, "Not Found", "admin user not found");
  }

  const auth = createAuth(c.env, new URL(c.req.url).origin);
  const headers = c.req.raw.headers;

  const nextRole = input.role;
  const roleChanged = nextRole !== undefined && nextRole !== before.role;
  if (roleChanged && nextRole !== undefined) {
    await callAuthApi(() =>
      auth.api.setRole({ body: { userId: id, role: nextRole }, headers }),
    );
  }

  const banChanged =
    input.banned !== undefined && input.banned !== before.banned;
  if (banChanged) {
    if (input.banned === true) {
      await callAuthApi(() =>
        auth.api.banUser({
          body: {
            userId: id,
            ...(input.banReason ? { banReason: input.banReason } : {}),
          },
          headers,
        }),
      );
    } else {
      await callAuthApi(() =>
        auth.api.unbanUser({ body: { userId: id }, headers }),
      );
    }
  }

  const after = await getAdminById(c.env.DB_ADMIN, id, now);
  if (!after) {
    throw new Error("admin user disappeared after update");
  }

  if (roleChanged) {
    await recordAudit(c.env.DB_ADMIN, {
      ...auditActor(c),
      action: "admin.role",
      target: `user:${id}`,
      before: { role: before.role },
      after: { role: after.role },
    });
  }
  if (banChanged) {
    await recordAudit(c.env.DB_ADMIN, {
      ...auditActor(c),
      action: input.banned === true ? "admin.ban" : "admin.unban",
      target: `user:${id}`,
      before: { banned: before.banned, banReason: before.banReason },
      after: { banned: after.banned, banReason: after.banReason },
    });
  }

  const body: UpdateAdminResponse = { admin: after };
  return c.json(body);
});

adminsRoutes.get("/admins/:id/sessions", async (c) => {
  const id = c.req.param("id");
  const now = new Date().toISOString();
  const admin = await getAdminById(c.env.DB_ADMIN, id, now);
  if (!admin) {
    return problemResponse(c, 404, "Not Found", "admin user not found");
  }

  const auth = createAuth(c.env, new URL(c.req.url).origin);
  const result = await callAuthApi(() =>
    auth.api.listUserSessions({
      body: { userId: id },
      headers: c.req.raw.headers,
    }),
  );

  const nowMs = Date.parse(now);
  const sessions: AdminSessionDto[] = result.sessions
    .map((session) => toSessionDto(session, nowMs))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const body: AdminSessionListResponse = { sessions };
  return c.json(body);
});

adminsRoutes.delete("/admins/:id/sessions/:sessionId", async (c) => {
  const id = c.req.param("id");
  const sessionId = c.req.param("sessionId");
  const now = new Date().toISOString();
  const admin = await getAdminById(c.env.DB_ADMIN, id, now);
  if (!admin) {
    return problemResponse(c, 404, "Not Found", "admin user not found");
  }

  const auth = createAuth(c.env, new URL(c.req.url).origin);
  const headers = c.req.raw.headers;
  const result = await callAuthApi(() =>
    auth.api.listUserSessions({ body: { userId: id }, headers }),
  );
  const target = result.sessions.find((session) => session.id === sessionId);
  if (!target) {
    return problemResponse(c, 404, "Not Found", "session not found");
  }

  await callAuthApi(() =>
    auth.api.revokeUserSession({
      body: { sessionToken: target.token },
      headers,
    }),
  );

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "admin.session_revoke",
    target: `session:${sessionId}`,
    before: { userId: id },
  });
  return c.body(null, 204);
});

adminsRoutes.post("/admins/:id/sessions/revoke-all", async (c) => {
  const id = c.req.param("id");
  const now = new Date().toISOString();
  const admin = await getAdminById(c.env.DB_ADMIN, id, now);
  if (!admin) {
    return problemResponse(c, 404, "Not Found", "admin user not found");
  }

  const auth = createAuth(c.env, new URL(c.req.url).origin);
  await callAuthApi(() =>
    auth.api.revokeUserSessions({
      body: { userId: id },
      headers: c.req.raw.headers,
    }),
  );

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "admin.session_revoke_all",
    target: `user:${id}`,
  });
  const body: RevokeAllSessionsResponse = { ok: true };
  return c.json(body);
});

/** Shape of the session fields the admin page needs. Token is read only to
 * pass to revokeUserSession and never leaves the server. */
interface AuthSessionLike {
  id: string;
  token: string;
  createdAt: Date | string;
  expiresAt: Date | string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

function toSessionDto(
  session: AuthSessionLike,
  nowMs: number,
): AdminSessionDto {
  const expiresAt = toIso(session.expiresAt);
  return {
    id: session.id,
    createdAt: toIso(session.createdAt),
    expiresAt,
    ipAddress: session.ipAddress ?? null,
    userAgent: session.userAgent ?? null,
    active: Date.parse(expiresAt) > nowMs,
  };
}

/** Runs a Better Auth API call, translating its APIError into the RFC 7807
 * shape the rest of the API uses. Better Auth exposes a numeric statusCode
 * alongside its string status, which Hono's onError does not understand. */
async function callAuthApi<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const statusCode =
      typeof error === "object" && error !== null && "statusCode" in error
        ? Number((error as { statusCode: unknown }).statusCode)
        : Number.NaN;
    if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 500) {
      throw new HTTPException(statusCode as 400, {
        message: error instanceof Error ? error.message : "request rejected",
      });
    }
    throw error;
  }
}
