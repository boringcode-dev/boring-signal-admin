// Backup/export endpoints. Mounted behind requireAdmin like every other admin
// route. Responses are attachments with nosniff so a browser never renders an
// export as HTML, and each collection is bounded by a hard row cap.

import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import type { DigestDto, SavedUsageRow } from "@shared/reads";

import { exportItems, type ItemExportRow } from "../d1-export";
import { listFeeds } from "../d1-feeds";
import { listDigests, listSavedUsage } from "../d1-read";
import type { AppEnv } from "../env";
import {
  buildOpml,
  toCsv,
  type CsvValue,
  type OpmlExportFeed,
} from "../export-format";
import { problemResponse } from "../http";

/** Hard bound on any single export response. */
export const EXPORT_ROW_CAP = 5000;

const CAP_DETAIL = `export is limited to ${EXPORT_ROW_CAP} rows; narrow the request with from/to`;

const exportFormatSchema = z.enum(["csv", "json"]).default("csv");

const feedsExportQuerySchema = z.object({});

const itemsExportQuerySchema = z.object({
  from: z.string().trim().max(64).optional(),
  to: z.string().trim().max(64).optional(),
  source: z.string().trim().max(120).optional(),
  format: exportFormatSchema,
});

const digestsExportQuerySchema = z.object({
  format: exportFormatSchema,
});

const savedExportQuerySchema = z.object({
  format: exportFormatSchema,
});

/** Parses/validates query-string input, raising a 400 problem on failure. */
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

/**
 * Normalizes a date bound to ISO-8601 UTC. Accepts anything Date.parse
 * understands, plus epoch seconds (<= 11 digits) and epoch milliseconds.
 */
function parseDateBound(
  raw: string | undefined,
  name: string,
): string | undefined {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") return undefined;

  let ms: number;
  if (/^\d+$/.test(trimmed)) {
    const value = Number(trimmed);
    // Second-precision epochs are ~10 digits; millisecond epochs ~13.
    ms = trimmed.length <= 11 ? value * 1000 : value;
  } else {
    ms = Date.parse(trimmed);
  }

  if (!Number.isFinite(ms)) {
    throw new HTTPException(400, {
      message: `invalid ${name} date: ${trimmed}`,
    });
  }
  return new Date(ms).toISOString();
}

function isoDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Attachment response with the safe headers every export shares. */
function download(
  c: Context,
  body: string,
  contentType: string,
  filename: string,
): Response {
  return c.body(body, 200, {
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="${filename}"`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
}

interface ItemExportDto {
  id: number;
  source: string;
  externalId: string;
  title: string;
  url: string;
  summary: string | null;
  author: string | null;
  score: number | null;
  commentsUrl: string | null;
  publishedAt: string | null;
  firstSeenAt: string | null;
  sourceRank: number | null;
}

function itemToDto(row: ItemExportRow): ItemExportDto {
  return {
    id: row.id,
    source: row.source,
    externalId: row.external_id,
    title: row.title,
    url: row.url,
    summary: row.summary,
    author: row.author,
    score: row.score,
    commentsUrl: row.comments_url,
    publishedAt: row.published_at,
    firstSeenAt: row.first_seen_at,
    sourceRank: row.source_rank,
  };
}

const ITEM_CSV_HEADER = [
  "id",
  "source",
  "externalId",
  "title",
  "url",
  "summary",
  "author",
  "score",
  "commentsUrl",
  "publishedAt",
  "firstSeenAt",
  "sourceRank",
] as const;

function itemToCsvRow(item: ItemExportDto): readonly CsvValue[] {
  return [
    item.id,
    item.source,
    item.externalId,
    item.title,
    item.url,
    item.summary,
    item.author,
    item.score,
    item.commentsUrl,
    item.publishedAt,
    item.firstSeenAt,
    item.sourceRank,
  ];
}

const DIGEST_CSV_HEADER = [
  "id",
  "windowStart",
  "windowEnd",
  "sourceScope",
  "model",
  "createdAt",
  "body",
] as const;

function digestToCsvRow(digest: DigestDto): readonly CsvValue[] {
  return [
    digest.id,
    digest.windowStart,
    digest.windowEnd,
    digest.sourceScope,
    digest.model,
    digest.createdAt,
    digest.body === null ? "" : JSON.stringify(digest.body),
  ];
}

const SAVED_CSV_HEADER = [
  "maskedKey",
  "articleCount",
  "totalBytes",
  "newestArchivedAt",
] as const;

function savedToCsvRow(row: SavedUsageRow): readonly CsvValue[] {
  return [
    row.maskedKey,
    row.articleCount,
    row.totalBytes,
    row.newestArchivedAt,
  ];
}

export const exportRoutes = new Hono<AppEnv>();

exportRoutes.get("/feeds/export", async (c) => {
  parseQuery(feedsExportQuerySchema, c.req.query());
  const feeds = await listFeeds(c.env.DB_SIGNAL);
  const entries: OpmlExportFeed[] = feeds.map((feed) => ({
    title: feed.title,
    url: feed.url,
    siteUrl: feed.siteUrl,
  }));
  return download(
    c,
    buildOpml(entries),
    "text/x-opml; charset=utf-8",
    `feeds-${isoDay()}.opml`,
  );
});

exportRoutes.get("/items/export", async (c) => {
  const input = parseQuery(itemsExportQuerySchema, c.req.query());
  const from = parseDateBound(input.from, "from");
  const to = parseDateBound(input.to, "to");
  if (from && to && from > to) {
    throw new HTTPException(400, {
      message: "from must be earlier than or equal to to",
    });
  }

  const rows = await exportItems(c.env.DB_SIGNAL, {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(input.source ? { source: input.source } : {}),
    limit: EXPORT_ROW_CAP + 1,
  });
  if (rows.length > EXPORT_ROW_CAP) {
    return problemResponse(c, 413, "Export too large", CAP_DETAIL);
  }

  const items = rows.map(itemToDto);
  const filename = `items-${isoDay()}`;

  if (input.format === "json") {
    return download(
      c,
      `${JSON.stringify(items, null, 2)}\n`,
      "application/json; charset=utf-8",
      `${filename}.json`,
    );
  }
  return download(
    c,
    toCsv(ITEM_CSV_HEADER, items.map(itemToCsvRow)),
    "text/csv; charset=utf-8",
    `${filename}.csv`,
  );
});

exportRoutes.get("/digests/export", async (c) => {
  const input = parseQuery(digestsExportQuerySchema, c.req.query());
  const digests = await listDigests(c.env.DB_SIGNAL, {
    limit: EXPORT_ROW_CAP + 1,
    offset: 0,
  });
  if (digests.length > EXPORT_ROW_CAP) {
    return problemResponse(c, 413, "Export too large", CAP_DETAIL);
  }

  const filename = `digests-${isoDay()}`;
  if (input.format === "json") {
    return download(
      c,
      `${JSON.stringify(digests, null, 2)}\n`,
      "application/json; charset=utf-8",
      `${filename}.json`,
    );
  }
  return download(
    c,
    toCsv(DIGEST_CSV_HEADER, digests.map(digestToCsvRow)),
    "text/csv; charset=utf-8",
    `${filename}.csv`,
  );
});

exportRoutes.get("/saved/export", async (c) => {
  const input = parseQuery(savedExportQuerySchema, c.req.query());
  const rows = await listSavedUsage(c.env.DB_SIGNAL, EXPORT_ROW_CAP + 1);
  if (rows.length > EXPORT_ROW_CAP) {
    return problemResponse(c, 413, "Export too large", CAP_DETAIL);
  }

  const filename = `saved-${isoDay()}`;
  if (input.format === "json") {
    return download(
      c,
      `${JSON.stringify(rows, null, 2)}\n`,
      "application/json; charset=utf-8",
      `${filename}.json`,
    );
  }
  return download(
    c,
    toCsv(SAVED_CSV_HEADER, rows.map(savedToCsvRow)),
    "text/csv; charset=utf-8",
    `${filename}.csv`,
  );
});
