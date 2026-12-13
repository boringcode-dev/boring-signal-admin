import { describe, expect, it } from "vitest";

import {
  isSummaryFresh,
  listItems,
  parseItemTimeBound,
  type ItemTimeBound,
} from "../functions/server/d1-read";
import { itemsQuerySchema } from "../functions/server/routes/reads";

interface CapturedQuery {
  sql: string;
  args: unknown[];
}

/** Minimal D1 stand-in that records each prepared statement and its binds. */
function captureDb(results: unknown[] = []) {
  const captured: CapturedQuery[] = [];
  const db = {
    prepare(sql: string) {
      const statement = {
        bind(...args: unknown[]) {
          captured.push({ sql, args });
          return statement;
        },
        async all() {
          return { results };
        },
      };
      return statement;
    },
  } as unknown as D1Database;
  return { db, captured };
}

/** Parses a bound that the tests expect to be valid. */
function bound(raw: string, kind: "from" | "to"): ItemTimeBound {
  const result = parseItemTimeBound(raw, kind);
  if (!result) throw new Error(`unexpected invalid bound: ${raw}`);
  return result;
}

describe("itemsQuerySchema", () => {
  it("defaults to the first page, recency order, and no filters", () => {
    expect(itemsQuerySchema.parse({})).toEqual({
      limit: 25,
      offset: 0,
      sort: "recency",
    });
  });

  it("normalizes an ISO date range and accepts both sorts", () => {
    const parsed = itemsQuerySchema.parse({
      from: "2026-01-01",
      to: "2026-01-31",
      sort: "score",
    });

    expect(parsed.from).toEqual({
      value: "2026-01-01T00:00:00.000Z",
      exclusive: false,
    });
    expect(parsed.to).toEqual({
      value: "2026-02-01T00:00:00.000Z",
      exclusive: true,
    });
    expect(parsed.sort).toBe("score");
  });

  it("rejects malformed and impossible dates", () => {
    const invalid = [
      "2026-13-01",
      "2026-02-30",
      "not-a-date",
      "2026-01-01T25:00:00Z",
      "2026-01-01T00:00:00",
    ];

    for (const field of ["from", "to"] as const) {
      for (const raw of invalid) {
        const result = itemsQuerySchema.safeParse({ [field]: raw });
        expect(result.success, `${field}=${raw}`).toBe(false);
        if (!result.success) {
          expect(result.error.issues[0]?.path).toEqual([field]);
        }
      }
    }
  });

  it("rejects an unknown sort", () => {
    const result = itemsQuerySchema.safeParse({ sort: "hot" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["sort"]);
    }
  });

  it("rejects a range whose to bound precedes from", () => {
    const result = itemsQuerySchema.safeParse({
      from: "2026-02-01",
      to: "2026-01-01",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["to"]);
    }
  });

  it("allows a same-day range because a date-only to includes the whole day", () => {
    expect(
      itemsQuerySchema.safeParse({
        from: "2026-01-01",
        to: "2026-01-01",
      }).success,
    ).toBe(true);
  });
});

describe("parseItemTimeBound", () => {
  it("starts a date-only from bound at UTC midnight", () => {
    expect(bound("2026-01-01", "from")).toEqual({
      value: "2026-01-01T00:00:00.000Z",
      exclusive: false,
    });
  });

  it("ends a date-only to bound at the next UTC midnight, exclusively", () => {
    const to = bound("2026-01-31", "to");
    expect(to).toEqual({
      value: "2026-02-01T00:00:00.000Z",
      exclusive: true,
    });

    // The whole selected day is inside the range; the next day is not.
    expect("2026-01-31T00:00:00.000Z" >= to.value).toBe(false);
    expect("2026-01-31T23:59:59.999Z" < to.value).toBe(true);
    expect("2026-02-01T00:00:00.000Z" < to.value).toBe(false);
  });

  it("treats the from boundary as inclusive", () => {
    const from = bound("2026-01-01", "from");
    expect("2026-01-01T00:00:00.000Z" >= from.value).toBe(true);
    expect("2025-12-31T23:59:59.999Z" >= from.value).toBe(false);
  });

  it("normalizes an offset timestamp to UTC and stays inclusive", () => {
    expect(bound("2026-01-01T12:30:00+02:00", "to")).toEqual({
      value: "2026-01-01T10:30:00.000Z",
      exclusive: false,
    });
  });

  it("returns null for impossible calendar dates", () => {
    expect(parseItemTimeBound("2026-02-30", "from")).toBeNull();
    expect(parseItemTimeBound("2026-13-01", "from")).toBeNull();
  });
});

describe("listItems", () => {
  it("combines search, source, and time filters with score ordering", async () => {
    const from = bound("2026-01-01", "from");
    const to = bound("2026-01-31", "to");
    const { db, captured } = captureDb();

    await listItems(db, {
      limit: 25,
      offset: 50,
      q: 'rust "async"',
      source: "feed:3",
      from,
      to,
      sort: "score",
    });

    const call = captured.at(0);
    if (!call) throw new Error("expected one prepared statement");

    expect(call.sql).toContain("JOIN items_fts ON items_fts.rowid = items.id");
    expect(call.sql).toContain("items_fts MATCH ?");
    expect(call.sql).toContain("items.source = ?");
    expect(call.sql).toContain(
      "coalesce(items.published_at, items.first_seen_at) >= ?",
    );
    expect(call.sql).toContain(
      "coalesce(items.published_at, items.first_seen_at) < ?",
    );
    expect(call.sql).toContain(
      "ORDER BY bm25(items_fts, 20.0, 4.0, 1.0, 1.0) ASC",
    );
    expect(call.sql).toContain("items.score IS NULL ASC");
    expect(call.sql).toContain("LIMIT ? OFFSET ?");
    expect(call.args).toEqual([
      '"rust ""async"""',
      "feed:3",
      from.value,
      to.value,
      26,
      50,
    ]);
  });

  it("compares a timestamp to bound inclusively", async () => {
    const to = bound("2026-01-31T12:00:00Z", "to");
    const { db, captured } = captureDb();

    await listItems(db, { limit: 10, offset: 0, to });

    const call = captured.at(0);
    if (!call) throw new Error("expected one prepared statement");
    expect(call.sql).toContain(
      "coalesce(items.published_at, items.first_seen_at) <= ?",
    );
    expect(call.args).toEqual([to.value, 11, 0]);
  });

  it("uses recency ordering when sort is omitted or recency", async () => {
    const { db, captured } = captureDb();

    await listItems(db, { limit: 10, offset: 0 });

    const call = captured.at(0);
    if (!call) throw new Error("expected one prepared statement");
    expect(call.sql).not.toContain("items.score IS NULL ASC");
    expect(call.sql).not.toContain("WHERE");
    expect(call.sql).toContain(
      "coalesce(items.published_at, items.first_seen_at) DESC",
    );
  });
});

describe("isSummaryFresh", () => {
  const NOW = Date.parse("2026-12-13T12:00:00.000Z");
  const DAY = 24 * 60 * 60 * 1000;

  it("treats rows younger than seven days as fresh", () => {
    expect(isSummaryFresh(new Date(NOW - 6 * DAY).toISOString(), NOW)).toBe(
      true,
    );
  });

  it("treats rows exactly seven days old as stale", () => {
    expect(isSummaryFresh(new Date(NOW - 7 * DAY).toISOString(), NOW)).toBe(
      false,
    );
  });

  it("treats older, null, and unparseable timestamps as stale", () => {
    expect(isSummaryFresh(new Date(NOW - 8 * DAY).toISOString(), NOW)).toBe(
      false,
    );
    expect(isSummaryFresh(null, NOW)).toBe(false);
    expect(isSummaryFresh("not-a-date", NOW)).toBe(false);
  });
});

const DAY = 24 * 60 * 60 * 1000;

const itemRow = {
  id: 1,
  source: "hackernews",
  external_id: "ai-1",
  title: "An item",
  url: "https://example.com/article",
  summary: "Feed excerpt.",
  author: null,
  score: null,
  comments_url: null,
  published_at: null,
  first_seen_at: "2026-12-01T00:00:00.000Z",
  source_rank: 0,
  ai_summary_markdown: null,
  ai_summary_model: null,
  ai_summary_created_at: null,
};

describe("listItems AI summaries", () => {
  it("joins the stored AI summary by url", async () => {
    const { db, captured } = captureDb();

    await listItems(db, { limit: 10, offset: 0 });

    const call = captured.at(0);
    if (!call) throw new Error("expected one prepared statement");
    expect(call.sql).toContain(
      "LEFT JOIN item_summaries ON item_summaries.url = items.url",
    );
    expect(call.sql).toContain(
      "item_summaries.summary_markdown AS ai_summary_markdown",
    );
    expect(call.sql).toContain("item_summaries.model AS ai_summary_model");
    expect(call.sql).toContain(
      "item_summaries.created_at AS ai_summary_created_at",
    );
  });

  it("maps a fresh stored summary onto the item", async () => {
    const generatedAt = new Date(Date.now() - 6 * DAY).toISOString();
    const { db } = captureDb([
      {
        ...itemRow,
        ai_summary_markdown: "TL;DR line.\n- one\n- two",
        ai_summary_model: "@cf/google/gemma-4-26b-a4b-it",
        ai_summary_created_at: generatedAt,
      },
    ]);

    const page = await listItems(db, { limit: 10, offset: 0 });

    expect(page.items[0]?.aiSummary).toEqual({
      markdown: "TL;DR line.\n- one\n- two",
      model: "@cf/google/gemma-4-26b-a4b-it",
      generatedAt,
      fresh: true,
    });
  });

  it("marks an old summary stale and maps a missing summary as null", async () => {
    const staleAt = new Date(Date.now() - 8 * DAY).toISOString();
    const first = captureDb([
      {
        ...itemRow,
        id: 1,
        ai_summary_markdown: "Old.",
        ai_summary_model: "m",
        ai_summary_created_at: staleAt,
      },
      { ...itemRow, id: 2, external_id: "ai-2" },
    ]);

    const page = await listItems(first.db, { limit: 10, offset: 0 });

    expect(page.items[0]?.aiSummary?.fresh).toBe(false);
    expect(page.items[1]?.aiSummary).toBeNull();
  });
});
