import { describe, expect, it } from "vitest";

import {
  DEFAULT_ADVANCE_GRACE_MS,
  insertRefreshRun,
  listRefreshRuns,
  parseStringArray,
  publishAndRecordRefresh,
  sourcesThatDidNotAdvance,
  type SourceAdvanceState,
} from "../functions/server/refresh-runs";

const GRACE = DEFAULT_ADVANCE_GRACE_MS;
const RUN_AT = "2026-01-01T00:00:00.000Z";
const RUN_MS = Date.parse(RUN_AT);

interface RecordedCall {
  sql: string;
  params: unknown[];
}

/**
 * Minimal D1 stand-in. `resolve(sql)` decides the rows an `all()` returns so
 * the two bindings in listRefreshRuns can answer independently; every bound
 * statement's SQL and params are captured for assertions.
 */
function stubDatabase(resolve: (sql: string) => unknown[] = () => []) {
  const calls: RecordedCall[] = [];

  const db = {
    prepare(sql: string) {
      const statement = () => ({
        async run() {
          return { success: true, meta: { changes: 1 }, results: [] };
        },
        async all() {
          return { success: true, meta: {}, results: resolve(sql) };
        },
        async first() {
          return resolve(sql)[0] ?? null;
        },
      });
      return {
        bind(...params: unknown[]) {
          calls.push({ sql, params });
          return statement();
        },
        ...statement(),
      };
    },
  } as unknown as D1Database;

  return { db, calls };
}

function fakeQueue(failFor: string[] = []) {
  return {
    async send(message: unknown) {
      const source = (message as { source: string }).source;
      if (failFor.includes(source)) throw new Error("queue unavailable");
    },
  } as unknown as Queue<unknown>;
}

describe("sourcesThatDidNotAdvance", () => {
  function state(
    source: string,
    lastAttemptAt: string | null,
  ): SourceAdvanceState {
    return { source, lastAttemptAt };
  }

  it("returns nothing inside the grace window", () => {
    expect(
      sourcesThatDidNotAdvance(
        { createdAt: RUN_AT, sources: ["github"] },
        [],
        RUN_MS + GRACE - 1,
      ),
    ).toEqual([]);
  });

  it("flags missing, stale, and equal-attempt sources after the grace window", () => {
    const states = [
      // An attempt recorded exactly at the run time did not advance past it.
      state("github", new Date(RUN_MS).toISOString()),
      state("hackernews", new Date(RUN_MS + 1000).toISOString()),
      state("feed:1", null),
    ];

    const didNotAdvance = sourcesThatDidNotAdvance(
      {
        createdAt: RUN_AT,
        sources: ["github", "hackernews", "feed:1", "feed:9"],
      },
      states,
      RUN_MS + GRACE,
    );

    expect(didNotAdvance).toEqual(["github", "feed:1", "feed:9"]);
  });

  it("judges exactly at the grace boundary", () => {
    const states = [state("github", new Date(RUN_MS).toISOString())];
    expect(
      sourcesThatDidNotAdvance(
        { createdAt: RUN_AT, sources: ["github"] },
        states,
        RUN_MS + GRACE,
      ),
    ).toEqual(["github"]);
  });

  it("checks only sources named by the run", () => {
    const states = [state("feed:2", null)];
    expect(
      sourcesThatDidNotAdvance(
        { createdAt: RUN_AT, sources: ["github"] },
        states,
        RUN_MS + GRACE,
      ),
    ).toEqual(["github"]);
  });

  it("reports each duplicated run source once", () => {
    expect(
      sourcesThatDidNotAdvance(
        { createdAt: RUN_AT, sources: ["github", "github"] },
        [],
        RUN_MS + GRACE,
      ),
    ).toEqual(["github"]);
  });

  it("never judges a run with an unparseable timestamp", () => {
    expect(
      sourcesThatDidNotAdvance(
        { createdAt: "not-a-date", sources: ["github"] },
        [],
        RUN_MS + GRACE,
      ),
    ).toEqual([]);
  });
});

describe("parseStringArray", () => {
  it("keeps only string members of a JSON array", () => {
    expect(parseStringArray('["github", 3, null, "feed:1"]')).toEqual([
      "github",
      "feed:1",
    ]);
  });

  it("returns an empty array for missing, corrupt, or non-array values", () => {
    expect(parseStringArray(null)).toEqual([]);
    expect(parseStringArray("   ")).toEqual([]);
    expect(parseStringArray("{not json")).toEqual([]);
    expect(parseStringArray('"a string"')).toEqual([]);
  });
});

describe("insertRefreshRun", () => {
  it("appends exactly one receipt row with the run's outcomes", async () => {
    const { db, calls } = stubDatabase();

    const receipt = await insertRefreshRun(
      db,
      {
        triggeredBy: "admin@example.com",
        sources: ["github", "feed:1", "github"],
        publishedCount: 1,
        failedSources: ["feed:1"],
      },
      RUN_MS,
    );

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.sql).toContain("INSERT INTO refresh_runs");
    expect(call.params).toEqual([
      receipt.id,
      "admin@example.com",
      RUN_AT,
      JSON.stringify(["github", "feed:1"]),
      1,
      JSON.stringify(["feed:1"]),
    ]);
    expect(receipt).toMatchObject({
      triggeredBy: "admin@example.com",
      createdAt: RUN_AT,
      sources: ["github", "feed:1"],
      publishedCount: 1,
      failedSources: ["feed:1"],
      didNotAdvance: [],
    });
    expect(receipt.id).toMatch(/^[0-9a-f-]{36}$/i);
  });
});

describe("publishAndRecordRefresh", () => {
  it("writes one receipt even when some queue sends fail", async () => {
    const { db, calls } = stubDatabase();

    const receipt = await publishAndRecordRefresh(
      db,
      fakeQueue(["feed:9"]),
      ["github", "feed:9", "hackernews"],
      "admin@example.com",
      RUN_MS,
    );

    const inserts = calls.filter((call) =>
      call.sql.includes("INSERT INTO refresh_runs"),
    );
    expect(inserts).toHaveLength(1);
    expect(receipt.sources).toEqual(["github", "feed:9", "hackernews"]);
    expect(receipt.publishedCount).toBe(2);
    expect(receipt.failedSources).toEqual(["feed:9"]);
    expect(inserts[0]!.params[5]).toBe(JSON.stringify(["feed:9"]));
  });
});

describe("listRefreshRuns", () => {
  it("returns receipts newest first with actor, outcomes, and the advance check", async () => {
    const nowMs = Date.parse("2026-01-01T01:00:00.000Z");
    const newerAt = new Date(nowMs - 10 * 60 * 1000).toISOString();
    const olderAt = new Date(nowMs - 30 * 60 * 1000).toISOString();

    const admin = stubDatabase(() => [
      {
        id: "run-new",
        triggered_by: "admin@example.com",
        created_at: newerAt,
        sources: JSON.stringify(["github", "feed:1"]),
        published_count: 1,
        failed_sources: JSON.stringify(["feed:1"]),
      },
      {
        id: "run-old",
        triggered_by: "ops@example.com",
        created_at: olderAt,
        sources: JSON.stringify(["feed:2"]),
        published_count: 0,
        failed_sources: JSON.stringify(["feed:2"]),
      },
    ]);
    const signal = stubDatabase(() => [
      {
        source: "github",
        last_attempt_at: new Date(Date.parse(newerAt) + 1000).toISOString(),
      },
      {
        source: "feed:1",
        last_attempt_at: new Date(Date.parse(newerAt) - 1000).toISOString(),
      },
      { source: "feed:2", last_attempt_at: null },
    ]);

    const runs = await listRefreshRuns(admin.db, signal.db, 5, nowMs);

    expect(admin.calls[0]!.params).toEqual([5]);
    expect(admin.calls[0]!.sql).toContain("ORDER BY created_at DESC");
    expect(runs.map((run) => run.id)).toEqual(["run-new", "run-old"]);
    expect(runs[0]).toMatchObject({
      triggeredBy: "admin@example.com",
      createdAt: newerAt,
      sources: ["github", "feed:1"],
      publishedCount: 1,
      failedSources: ["feed:1"],
      // github advanced; feed:1's attempt predates the run.
      didNotAdvance: ["feed:1"],
    });
    expect(runs[1]!.didNotAdvance).toEqual(["feed:2"]);
  });
});
