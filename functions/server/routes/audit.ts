// Audit-trail read endpoint. Mounted behind requireAdmin, so every request
// runs with an authenticated admin session.

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import type { AuditLogResponse } from "@shared/audit";

import { listAuditEntries } from "../audit";
import type { AppEnv } from "../env";

const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  action: z.string().trim().max(120).optional(),
});

export const auditRoutes = new Hono<AppEnv>();

auditRoutes.get("/audit", async (c) => {
  const result = auditQuerySchema.safeParse(c.req.query());
  if (!result.success) {
    throw new HTTPException(400, {
      message: result.error.issues
        .map((issue) =>
          issue.path.length > 0
            ? `${issue.path.join(".")}: ${issue.message}`
            : issue.message,
        )
        .join("; "),
    });
  }

  const { limit, action } = result.data;
  const entries = await listAuditEntries(c.env.DB_ADMIN, {
    limit,
    ...(action ? { action } : {}),
  });

  const body: AuditLogResponse = {
    entries,
    limit,
    action: action ?? null,
  };
  return c.json(body);
});
