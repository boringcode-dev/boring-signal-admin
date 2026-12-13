// Read-only admin API. Mounted behind requireAdmin, so every handler runs
// with an authenticated admin session.

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { paginationSchema, refreshRequestSchema } from "@shared/contracts";
import {
  ITEM_SORT_VALUES,
  type ArticlePreviewDto,
  type RefreshResult,
} from "@shared/reads";

import { auditActor, recordAudit } from "../audit";
import {
  getDashboard,
  getItemById,
  listDigests,
  listItems,
  listSavedUsage,
  listSources,
  parseItemTimeBound,
  type ItemTimeBound,
} from "../d1-read";
import type { AppEnv } from "../env";
import { parseBody, problemResponse } from "../http";
import {
  normalizePreviewPayload,
  normalizePreviewUrl,
  signalPreviewCacheRequest,
} from "../preview";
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

const previewQuerySchema = z.object({
  fetch: z.enum(["0", "1"]).default("0"),
});

const PREVIEW_FETCH_TIMEOUT_MS = 25_000;

/** Reads signal's preview cache entry; any cache failure is just a miss. */
async function readSignalPreviewCache(
  request: Request,
): Promise<Response | null> {
  try {
    return (await caches.default.match(request)) ?? null;
  } catch {
    return null;
  }
}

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

readsRoutes.get("/items/:id/preview", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    throw new HTTPException(400, { message: "invalid item id" });
  }
  const { fetch: shouldFetch } = parseQuery(previewQuerySchema, c.req.query());

  const item = await getItemById(c.env.DB_SIGNAL, id);
  if (!item) {
    throw new HTTPException(404, { message: "unknown item" });
  }

  const target = normalizePreviewUrl(item.url);
  if (!target) {
    return problemResponse(c, 422, "preview is not available for this article");
  }

  // A cache hit is the whole point: signal populated this entry when a
  // reader previewed the article recently, so no generation work runs here.
  const cachedResponse = await readSignalPreviewCache(
    signalPreviewCacheRequest(target),
  );
  if (cachedResponse) {
    const payload = normalizePreviewPayload(
      await cachedResponse.json().catch(() => null),
    );
    if (payload) {
      c.header("Cache-Control", "no-store");
      return c.json({ cached: true, ...payload });
    }
  }

  if (shouldFetch === "0") {
    const miss: ArticlePreviewDto = {
      cached: false,
      url: item.url,
      title: null,
      siteName: null,
      byline: null,
      publishedAt: null,
      readingMinutes: null,
      blocks: [],
      reason: "not_cached",
    };
    c.header("Cache-Control", "no-store");
    return c.json(miss);
  }

  const origin = c.env.SIGNAL_ORIGIN?.trim();
  if (!origin) {
    throw new HTTPException(503, {
      message: "signal origin is not configured",
    });
  }

  let response: Response;
  try {
    const signalUrl = new URL("/api/preview", origin);
    signalUrl.searchParams.set("url", item.url);
    response = await fetch(signalUrl.toString(), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(PREVIEW_FETCH_TIMEOUT_MS),
    });
  } catch {
    return problemResponse(c, 502, "preview service is unreachable");
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const reason =
      body !== null &&
      typeof body === "object" &&
      "reason" in body &&
      typeof body.reason === "string"
        ? body.reason
        : `signal returned HTTP ${response.status}`;
    const status =
      response.status === 429
        ? 429
        : response.status === 404 || response.status === 422
          ? 422
          : 502;
    return problemResponse(
      c,
      status,
      "preview is not available for this article",
      reason,
    );
  }

  const payload = normalizePreviewPayload(
    await response.json().catch(() => null),
  );
  if (!payload) {
    return problemResponse(c, 502, "preview response was not readable");
  }
  // Signal owns its cache; this response is authenticated and uncached.
  c.header("Cache-Control", "no-store");
  return c.json({ cached: false, ...payload });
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
