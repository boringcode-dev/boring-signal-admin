// Read-only admin API. Mounted behind requireAdmin, so every handler runs
// with an authenticated admin session.

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { paginationSchema, refreshRequestSchema } from "@shared/contracts";
import { ITEM_SORT_VALUES, type RefreshResult } from "@shared/reads";

import { auditActor, recordAudit } from "../audit";
import {
  getDashboard,
  listDigests,
  listItems,
  listSavedUsage,
  listSources,
  parseItemTimeBound,
  type ItemTimeBound,
} from "../d1-read";
import type { AppEnv } from "../env";
import { parseBody } from "../http";
import { listConfiguredSources } from "../queue";
import { publishAndRecordRefresh } from "../refresh-runs";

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

export const itemsQuerySchema = paginationSchema
  .extend({
    source: z.string().trim().max(120).optional(),
    q: z.string().trim().max(200).optional(),
    from: timeBoundSchema("from").optional(),
    to: timeBoundSchema("to").optional(),
    sort: z.enum(ITEM_SORT_VALUES).default("recency"),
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

const savedQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** Validates query-string input, raising a 400 problem on failure. */
function parseQuery<S extends z.ZodType>(
  schema: S,
  input: Record<string, string>,
): z.infer<S> {
  const result = schema.safeParse(input);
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
  return result.data;
}

export const readsRoutes = new Hono<AppEnv>();

readsRoutes.get("/dashboard", async (c) => {
  return c.json(await getDashboard(c.env.DB_SIGNAL, Date.now()));
});

readsRoutes.get("/sources", async (c) => {
  return c.json(await listSources(c.env.DB_SIGNAL, Date.now()));
});

readsRoutes.get("/items", async (c) => {
  const input = parseQuery(itemsQuerySchema, c.req.query());
  const page = await listItems(c.env.DB_SIGNAL, {
    limit: input.limit,
    offset: input.offset,
    ...(input.source ? { source: input.source } : {}),
    ...(input.q ? { q: input.q } : {}),
    ...(input.from ? { from: input.from } : {}),
    ...(input.to ? { to: input.to } : {}),
    sort: input.sort,
  });
  return c.json(page);
});

readsRoutes.get("/digests", async (c) => {
  const { limit, offset } = parseQuery(paginationSchema, c.req.query());
  return c.json(await listDigests(c.env.DB_SIGNAL, { limit, offset }));
});

readsRoutes.get("/saved", async (c) => {
  const { limit } = parseQuery(savedQuerySchema, c.req.query());
  return c.json(await listSavedUsage(c.env.DB_SIGNAL, limit));
});

readsRoutes.post("/refresh", async (c) => {
  const { source } = await parseBody(c, refreshRequestSchema);
  const configured = await listConfiguredSources(c.env.DB_SIGNAL);
  const requested = source?.trim();

  if (requested && !configured.includes(requested)) {
    throw new HTTPException(400, {
      message: `unknown source: ${requested}`,
    });
  }

  const targets = requested ? [requested] : configured;
  const nowMs = Date.now();
  // One receipt per action, written even when some sends fail; the failures
  // are recorded on the receipt rather than thrown away.
  const receipt = await publishAndRecordRefresh(
    c.env.DB_ADMIN,
    c.env.REFRESH_QUEUE,
    targets,
    c.get("session")?.email ?? "unknown",
    nowMs,
  );
  const failed = new Set(receipt.failedSources);
  const body: RefreshResult = {
    published: receipt.publishedCount,
    sources: receipt.sources.filter((source) => !failed.has(source)),
    failedSources: receipt.failedSources,
  };
  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "refresh",
    target: requested ?? "all",
    after: body,
  });
  return c.json(body);
});
