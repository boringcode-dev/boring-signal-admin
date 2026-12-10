// Audit-trail read endpoint. Mounted behind requireAdmin, so every request
// runs with an authenticated admin session.

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import type { AuditLogResponse } from "@shared/audit";

import { listAuditEntries } from "../audit";
import { parseItemTimeBound, type ItemTimeBound } from "../d1-read";
import type { AppEnv } from "../env";

const timeBoundSchema = (kind: "from" | "to") =>
  z
    .string()
    .trim()
    .min(1)
    .transform((value, ctx): ItemTimeBound => {
      const bound = parseItemTimeBound(value, kind);
      if (!bound) {
        ctx.addIssue({
          code: "custom",
          message:
            "must be an ISO-8601 date (YYYY-MM-DD) or timestamp with a timezone offset",
        });
        return z.NEVER;
      }
      return bound;
    });

const auditQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    action: z.string().trim().max(120).optional(),
    actor: z.string().trim().max(120).optional(),
    q: z.string().trim().max(120).optional(),
    from: timeBoundSchema("from").optional(),
    to: timeBoundSchema("to").optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.from || !value.to) return;
    const fromMs = Date.parse(value.from.value);
    const toMs = Date.parse(value.to.value);
    if (fromMs > toMs || (fromMs === toMs && value.to.exclusive)) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "must not be before from",
      });
    }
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

  const { limit, action, actor, q, from, to } = result.data;
  const entries = await listAuditEntries(c.env.DB_ADMIN, {
    limit,
    ...(action ? { action } : {}),
    ...(actor ? { actor } : {}),
    ...(q ? { q } : {}),
    ...(from ? { from: from.value } : {}),
    ...(to ? { to: to.value, toExclusive: to.exclusive } : {}),
  });

  const body: AuditLogResponse = {
    entries,
    limit,
    filters: {
      action: action ?? null,
      actor: actor ?? null,
      q: q ?? null,
      from: from?.value ?? null,
      to: to?.value ?? null,
    },
  };
  return c.json(body);
});
