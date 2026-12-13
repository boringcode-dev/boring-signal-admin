import { describe, expect, it } from "vitest";

import { MAX_FEEDS_PER_INSTANCE } from "../shared/contracts";
import { analyticsWindow } from "../shared/system";
import { buildBuildInfo, buildSystemConfig } from "../functions/server/system";
import { getSummaryStats, getTableUsage } from "../functions/server/d1-system";
import { loadAnalytics, type AnalyticsFetcher } from "../shared/analytics";

const NOW = Date.parse("2026-12-04T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe("buildSystemConfig", () => {
  it("assembles the cap, built-in SLOs, auth URL, and environment", () => {
    const config = buildSystemConfig({
      BETTER_AUTH_URL: "https://admin.example.test",
      ENVIRONMENT: "production",
    });

    expect(config.maxFeedsPerInstance).toBe(MAX_FEEDS_PER_INSTANCE);
    expect(config.maxFeedsPerInstance).toBe(20);
    expect(config.stalenessSlo).toEqual([
      { source: "hackernews", maxStalenessMs: 2 * HOUR },
      { source: "github", maxStalenessMs: 2 * HOUR },
      { source: "huggingface", maxStalenessMs: 26 * HOUR },
    ]);
    expect(config.stalenessFallbackMs).toBe(2 * HOUR);
    expect(config.betterAuthUrl).toBe("https://admin.example.test");
    expect(config.environment).toBe("production");
  });

  it("reports a missing environment as null", () => {
    const config = buildSystemConfig({
      BETTER_AUTH_URL: "https://admin.example.test",
      ENVIRONMENT: "   ",
    });
    expect(config.environment).toBeNull();
  });
});

describe("buildBuildInfo", () => {
  it("reads Pages build metadata when present", () => {
    expect(
      buildBuildInfo({
        CF_PAGES_COMMIT_SHA: "abc123",
        CF_PAGES_BRANCH: "main",
        CF_PAGES_URL: "https://abc123.boring-signal-admin.pages.dev",
        CF_PAGES_COMMIT_TIME: "2026-12-04T10:00:00.000Z",
      }),
    ).toEqual({
      commitSha: "abc123",
      branch: "main",
      url: "https://abc123.boring-signal-admin.pages.dev",
      builtAt: "2026-12-04T10:00:00.000Z",
    });
  });

  it("returns nulls when no build metadata is available", () => {
    expect(buildBuildInfo({})).toEqual({
      commitSha: null,
      branch: null,
      url: null,
      builtAt: null,
    });
  });

  it("treats blank values as absent instead of empty strings", () => {
    expect(
      buildBuildInfo({ CF_PAGES_COMMIT_SHA: "  ", CF_PAGES_BRANCH: "" }),
    ).toEqual({
      commitSha: null,
      branch: null,
      url: null,
      builtAt: null,
    });
  });
});

describe("analyticsWindow", () => {
  it("is a fixed 24-hour window ending at now", () => {
    expect(analyticsWindow(NOW)).toEqual({
      since: new Date(NOW - DAY).toISOString(),
      until: new Date(NOW).toISOString(),
    });
  });
});

interface TableRows {
  feeds: { total: number; bytes: number };
  digests: { total: number; bytes: number };
  saved: { total: number; bytes: number };
  summaries: { total: number; bytes: number };
  items: { value: number };
}

function fakeSignalDb(rows: TableRows): {
  db: D1Database;
  queries: string[];
} {
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      queries.push(sql);
      return {
        first: async () => {
          if (sql.includes("FROM feeds")) return rows.feeds;
          if (sql.includes("FROM digests")) return rows.digests;
          if (sql.includes("FROM saved_articles")) return rows.saved;
          if (sql.includes("FROM item_summaries")) return rows.summaries;
          if (sql.includes("item_counters")) return rows.items;
          return null;
        },
      };
    },
  } as unknown as D1Database;
  return { db, queries };
}

describe("getTableUsage", () => {
  const rows: TableRows = {
    feeds: { total: 3, bytes: 120 },
    digests: { total: 4, bytes: 2048 },
    saved: { total: 5, bytes: 4096 },
    summaries: { total: 6, bytes: 5120 },
    items: { value: 900 },
  };

  it("counts small tables and reads items from item_counters", async () => {
    const { db } = fakeSignalDb(rows);

    await expect(getTableUsage(db)).resolves.toEqual([
      {
        name: "feeds",
        count: 3,
        estimatedBytes: 120,
        countSource: "count",
      },
      {
        name: "digests",
        count: 4,
        estimatedBytes: 2048,
        countSource: "count",
      },
      {
        name: "saved_articles",
        count: 5,
        estimatedBytes: 4096,
        countSource: "count",
      },
      {
        name: "item_summaries",
        count: 6,
        estimatedBytes: 5120,
        countSource: "count",
      },
      {
        name: "items",
        count: 900,
        estimatedBytes: null,
        countSource: "counter",
      },
    ]);
  });

  it("never scans the items table", async () => {
    const { db, queries } = fakeSignalDb(rows);
    await getTableUsage(db);

    expect(queries.some((sql) => /\bFROM\s+items\b/i.test(sql))).toBe(false);
    expect(queries.some((sql) => sql.includes("item_counters"))).toBe(true);
  });

  it("defaults missing counts and sizes to zero", async () => {
    const emptyDb = {
      prepare() {
        return { first: async () => null };
      },
    } as unknown as D1Database;

    const tables = await getTableUsage(emptyDb);
    expect(tables.map((table) => table.count)).toEqual([0, 0, 0, 0, 0]);
    expect(tables[4]?.estimatedBytes).toBeNull();
  });
});

/** D1 stand-in for the grouped summary-stats query. */
function summaryDb(rows: unknown[]) {
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      queries.push(sql);
      return {
        bind: () => ({ all: async () => ({ results: rows }) }),
      };
    },
  } as unknown as D1Database;
  return { db, queries };
}

describe("getSummaryStats", () => {
  it("aggregates totals, freshness, models, and the date range", async () => {
    const { db, queries } = summaryDb([
      {
        model: "@cf/google/gemma-4-26b-a4b-it",
        total: 5,
        fresh: 3,
        oldest: "2026-12-01T00:00:00.000Z",
        newest: "2026-12-13T10:00:00.000Z",
      },
      {
        model: "@cf/meta/llama-3.2-3b-instruct",
        total: 2,
        fresh: 0,
        oldest: "2026-11-01T00:00:00.000Z",
        newest: "2026-12-05T00:00:00.000Z",
      },
    ]);

    const stats = await getSummaryStats(db, NOW);

    expect(queries[0]).toContain("FROM item_summaries");
    expect(queries[0]).toContain("GROUP BY model");
    expect(stats).toEqual({
      total: 7,
      fresh: 3,
      stale: 4,
      models: [
        { model: "@cf/google/gemma-4-26b-a4b-it", count: 5 },
        { model: "@cf/meta/llama-3.2-3b-instruct", count: 2 },
      ],
      oldestAt: "2026-11-01T00:00:00.000Z",
      newestAt: "2026-12-13T10:00:00.000Z",
    });
  });

  it("returns zeros and nulls when no summaries exist", async () => {
    const { db } = summaryDb([]);

    await expect(getSummaryStats(db, NOW)).resolves.toEqual({
      total: 0,
      fresh: 0,
      stale: 0,
      models: [],
      oldestAt: null,
      newestAt: null,
    });
  });
});

const ANALYTICS_ENV = {
  CLOUDFLARE_ACCOUNT_ID: "account-id",
  CF_ANALYTICS_API_TOKEN: "read-token",
};

function account(fields: Record<string, unknown>) {
  return { data: { viewer: { accounts: [fields] } } };
}

const rowsPayload = (rowsRead: number, rowsWritten: number) =>
  account({
    d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead, rowsWritten } }],
  });

const storagePayload = (...sizes: number[]) =>
  account({
    d1StorageAdaptiveGroups: sizes.map((databaseSizeBytes, index) => ({
      max: { databaseSizeBytes },
      dimensions: { databaseId: `db-${index}` },
    })),
  });

const queuePayload = (billableOperations: number) =>
  account({
    queueMessageOperationsAdaptiveGroups: [{ sum: { billableOperations } }],
  });

const workerPayload = (requests: number) =>
  account({ workersInvocationsAdaptive: [{ sum: { requests } }] });

const aiPayload = (totalNeurons: number) =>
  account({ aiInferenceAdaptiveGroups: [{ sum: { totalNeurons } }] });

/** Answers each dataset query from the payload registered for it, keyed by
 * a substring of the query text. */
function fetcherByDataset(payloads: Record<string, unknown>): {
  fetcher: AnalyticsFetcher;
  calls: string[];
} {
  const calls: string[] = [];
  const fetcher: AnalyticsFetcher = async (_input, init) => {
    const body = JSON.parse(String(init.body)) as { query: string };
    calls.push(body.query);
    const marker = Object.keys(payloads).find((key) =>
      body.query.includes(key),
    );
    const payload = marker
      ? payloads[marker]
      : { errors: [{ message: "unknown dataset" }] };
    return { ok: true, status: 200, json: async () => payload };
  };
  return { fetcher, calls };
}

describe("loadAnalytics", () => {
  it("degrades to not_configured without a token and makes no request", async () => {
    let called = false;
    const fetcher: AnalyticsFetcher = async () => {
      called = true;
      throw new Error("should not be called");
    };

    const result = await loadAnalytics(
      { CLOUDFLARE_ACCOUNT_ID: "account-id" },
      NOW,
      fetcher,
    );

    expect(result.status).toBe("not_configured");
    expect(result.usage).toBeNull();
    expect(result.reason).toContain("token");
    expect(result.unavailable.rowsRead).toContain("token");
    expect(result.unavailable.workerRequests).toContain("token");
    expect(result.unavailable.aiNeurons).toContain("token");
    expect(result.window.until).toBe(new Date(NOW).toISOString());
    expect(called).toBe(false);
  });

  it("measures every dataset independently", async () => {
    const { fetcher, calls } = fetcherByDataset({
      d1AnalyticsAdaptiveGroups: rowsPayload(15, 3),
      d1StorageAdaptiveGroups: storagePayload(100, 200),
      queueMessageOperationsAdaptiveGroups: queuePayload(4),
      workersInvocationsAdaptive: workerPayload(12),
      aiInferenceAdaptiveGroups: aiPayload(706.67),
    });

    const result = await loadAnalytics(ANALYTICS_ENV, NOW, fetcher);

    expect(calls).toHaveLength(5);
    expect(result.status).toBe("ok");
    expect(result.reason).toBeNull();
    expect(result.usage).toEqual({
      rowsRead: 15,
      rowsWritten: 3,
      storageBytes: 300,
      queueOperations: 4,
      workerRequests: 12,
      aiNeurons: 706.67,
    });
    expect(result.unavailable).toEqual({});
  });

  it("keeps the other values when one dataset fails", async () => {
    const { fetcher } = fetcherByDataset({
      d1AnalyticsAdaptiveGroups: { errors: [{ message: "unknown field" }] },
      d1StorageAdaptiveGroups: storagePayload(100),
      queueMessageOperationsAdaptiveGroups: queuePayload(4),
      workersInvocationsAdaptive: workerPayload(12),
      aiInferenceAdaptiveGroups: aiPayload(10),
    });

    const result = await loadAnalytics(ANALYTICS_ENV, NOW, fetcher);

    expect(result.status).toBe("ok");
    expect(result.usage).toMatchObject({
      rowsRead: null,
      rowsWritten: null,
      storageBytes: 100,
      queueOperations: 4,
      workerRequests: 12,
      aiNeurons: 10,
    });
    expect(result.unavailable.rowsRead).toContain("unknown field");
    expect(result.unavailable.storageBytes).toBeUndefined();
  });

  it("treats empty counter datasets as zero but empty storage as unmeasured", async () => {
    const empty = account({});
    const { fetcher } = fetcherByDataset({
      d1AnalyticsAdaptiveGroups: empty,
      d1StorageAdaptiveGroups: empty,
      queueMessageOperationsAdaptiveGroups: empty,
      workersInvocationsAdaptive: empty,
      aiInferenceAdaptiveGroups: empty,
    });

    const result = await loadAnalytics(ANALYTICS_ENV, NOW, fetcher);

    expect(result.status).toBe("ok");
    expect(result.usage).toEqual({
      rowsRead: 0,
      rowsWritten: 0,
      storageBytes: null,
      queueOperations: 0,
      workerRequests: 0,
      aiNeurons: 0,
    });
    expect(result.unavailable.storageBytes).toContain("no rows");
  });

  it("reports an HTTP failure per dataset without throwing", async () => {
    const result = await loadAnalytics(ANALYTICS_ENV, NOW, async () => ({
      ok: false,
      status: 403,
      json: async () => ({}),
    }));

    expect(result.status).toBe("error");
    expect(result.usage).toBeNull();
    expect(result.reason).toContain("403");
    expect(result.unavailable.rowsRead).toContain("403");
  });

  it("reports a malformed response instead of throwing", async () => {
    const { fetcher } = fetcherByDataset({
      query: { data: {} },
    });

    const result = await loadAnalytics(ANALYTICS_ENV, NOW, fetcher);

    expect(result.status).toBe("error");
    expect(result.reason).toContain("no account data");
  });

  it("reports a transport failure instead of throwing", async () => {
    const result = await loadAnalytics(ANALYTICS_ENV, NOW, async () => {
      throw new Error("network down");
    });

    expect(result.status).toBe("error");
    expect(result.reason).toBe("network down");
  });
});
