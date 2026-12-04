import { describe, expect, it } from "vitest";

import { MAX_FEEDS_PER_INSTANCE } from "../shared/contracts";
import {
  analyticsWindow,
  buildBuildInfo,
  buildSystemConfig,
} from "../functions/server/system";
import { getTableUsage } from "../functions/server/d1-system";
import {
  loadAnalytics,
  type AnalyticsFetcher,
} from "../functions/server/analytics";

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
    expect(tables.map((table) => table.count)).toEqual([0, 0, 0, 0]);
    expect(tables[3]?.estimatedBytes).toBeNull();
  });
});

function okFetcher(payload: unknown): AnalyticsFetcher {
  return async () => ({
    ok: true,
    status: 200,
    json: async () => payload,
  });
}

const ANALYTICS_ENV = {
  CLOUDFLARE_ACCOUNT_ID: "account-id",
  CF_ANALYTICS_API_TOKEN: "read-token",
};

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
    expect(result.window.until).toBe(new Date(NOW).toISOString());
    expect(called).toBe(false);
  });

  it("sums D1, storage, and queue usage from a successful response", async () => {
    const result = await loadAnalytics(
      ANALYTICS_ENV,
      NOW,
      okFetcher({
        data: {
          viewer: {
            accounts: [
              {
                d1AnalyticsAdaptiveGroups: [
                  { sum: { rowsRead: 10, rowsWritten: 2 } },
                  { sum: { rowsRead: 5, rowsWritten: 1 } },
                ],
                d1StorageAdaptiveGroups: [
                  {
                    max: { databaseSizeBytes: 100 },
                    dimensions: { databaseId: "a" },
                  },
                  {
                    max: { databaseSizeBytes: 200 },
                    dimensions: { databaseId: "b" },
                  },
                ],
                queueMessageOperationsAdaptiveGroups: [
                  { sum: { billableOperations: 4 } },
                ],
              },
            ],
          },
        },
      }),
    );

    expect(result.status).toBe("ok");
    expect(result.reason).toBeNull();
    expect(result.usage).toEqual({
      rowsRead: 15,
      rowsWritten: 3,
      storageBytes: 300,
      queueOperations: 4,
    });
  });

  it("leaves unmeasured storage and queue usage null", async () => {
    const result = await loadAnalytics(
      ANALYTICS_ENV,
      NOW,
      okFetcher({
        data: {
          viewer: {
            accounts: [{ d1AnalyticsAdaptiveGroups: [] }],
          },
        },
      }),
    );

    expect(result.status).toBe("ok");
    expect(result.usage).toEqual({
      rowsRead: 0,
      rowsWritten: 0,
      storageBytes: null,
      queueOperations: null,
    });
  });

  it("reports an HTTP failure without throwing", async () => {
    const result = await loadAnalytics(ANALYTICS_ENV, NOW, async () => ({
      ok: false,
      status: 403,
      json: async () => ({}),
    }));

    expect(result.status).toBe("error");
    expect(result.usage).toBeNull();
    expect(result.reason).toContain("403");
  });

  it("reports GraphQL errors instead of returning partial usage", async () => {
    const result = await loadAnalytics(
      ANALYTICS_ENV,
      NOW,
      okFetcher({ errors: [{ message: "unknown dataset" }] }),
    );

    expect(result.status).toBe("error");
    expect(result.reason).toContain("unknown dataset");
  });

  it("reports a malformed response instead of throwing", async () => {
    const result = await loadAnalytics(
      ANALYTICS_ENV,
      NOW,
      okFetcher({ data: {} }),
    );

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
