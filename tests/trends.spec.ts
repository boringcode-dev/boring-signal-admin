import { describe, expect, it } from "vitest";

import {
  assembleTrends,
  buildTrendWindow,
  getTrends,
  type TrendWindow,
} from "../functions/server/d1-read";

/** A fixed clock: 2026-12-04T12:00:00Z, mid-day so offsets stay on-date. */
const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);

/**
 * Minimal D1 stand-in. `getTrends` only uses prepare().bind().all() and
 * prepare().all(), so the stub answers by matching a substring of the SQL and
 * records the arguments each statement was bound with.
 */
class StubD1 {
  readonly binds: unknown[][] = [];

  constructor(
    private readonly data: {
      items?: ReadonlyArray<Record<string, unknown>>;
      digests?: ReadonlyArray<Record<string, unknown>>;
      sync?: ReadonlyArray<Record<string, unknown>>;
    },
  ) {}

  prepare(sql: string) {
    const rows = (): ReadonlyArray<Record<string, unknown>> => {
      if (sql.includes("FROM items")) return this.data.items ?? [];
      if (sql.includes("FROM digests")) return this.data.digests ?? [];
      if (sql.includes("FROM sync_state")) return this.data.sync ?? [];
      throw new Error(`unexpected SQL in stub: ${sql}`);
    };
    const all = async () => ({ results: rows() });
    return {
      bind: (...args: unknown[]) => {
        this.binds.push(args);
        return { all };
      },
      all,
    };
  }
}

function asDb(stub: StubD1): Parameters<typeof getTrends>[0] {
  return stub as unknown as Parameters<typeof getTrends>[0];
}

const WINDOW: TrendWindow = buildTrendWindow(3, NOW);

describe("buildTrendWindow", () => {
  it("builds a contiguous window ending today in UTC", () => {
    expect(WINDOW.days).toBe(3);
    expect(WINDOW.dates).toEqual(["2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(WINDOW.startIso).toBe("2026-12-02T00:00:00.000Z");
    expect(WINDOW.endIso).toBe("2026-12-05T00:00:00.000Z");
  });

  it("clamps the window to the 1–90 day bounds", () => {
    expect(buildTrendWindow(500, NOW).days).toBe(90);
    expect(buildTrendWindow(500, NOW).dates).toHaveLength(90);
    expect(buildTrendWindow(0, NOW).days).toBe(1);
    expect(buildTrendWindow(-5, NOW).days).toBe(1);
  });

  it("falls back to the 30-day default for a non-finite value", () => {
    expect(buildTrendWindow(Number.NaN, NOW).days).toBe(30);
  });
});

describe("assembleTrends", () => {
  it("assembles daily series, per-source totals, cadence, and buckets", () => {
    const data = assembleTrends({
      window: WINDOW,
      itemRows: [
        { day: "2026-12-03", source: "hackernews", count: 5 },
        { day: "2026-12-03", source: "feed:1", count: 2 },
        { day: "2026-12-04", source: "hackernews", count: 3 },
      ],
      digestRows: [{ day: "2026-12-03", count: 1 }],
      sourceRows: [
        {
          source: "hackernews",
          lastSuccessAt: new Date(NOW - 30 * 60_000).toISOString(),
          label: "Hacker News",
        },
        {
          source: "feed:1",
          lastSuccessAt: new Date(NOW - 10 * 3_600_000).toISOString(),
          label: "Example",
        },
      ],
      nowMs: NOW,
    });

    expect(data.days).toBe(3);
    expect(data.windowStart).toBe("2026-12-02");
    expect(data.windowEnd).toBe("2026-12-04");
    expect(data.itemsTotal).toBe(10);
    expect(data.digestsTotal).toBe(1);

    expect(data.daily).toEqual([
      { date: "2026-12-02", total: 0, bySource: {} },
      {
        date: "2026-12-03",
        total: 7,
        bySource: { hackernews: 5, "feed:1": 2 },
      },
      { date: "2026-12-04", total: 3, bySource: { hackernews: 3 } },
    ]);

    // Largest total first, with a zero-filled per-day series.
    expect(data.sources.map((source) => source.source)).toEqual([
      "hackernews",
      "feed:1",
    ]);
    expect(data.sources[0]).toMatchObject({
      label: "Hacker News",
      total: 8,
      series: [0, 5, 3],
    });
    expect(data.sources[1]).toMatchObject({
      label: "Example",
      total: 2,
      series: [0, 2, 0],
    });

    expect(data.digestCadence).toEqual([
      { date: "2026-12-02", count: 0 },
      { date: "2026-12-03", count: 1 },
      { date: "2026-12-04", count: 0 },
    ]);

    expect(data.staleness).toEqual([
      { bucket: "under_1h", count: 1 },
      { bucket: "1_to_6h", count: 0 },
      { bucket: "6_to_24h", count: 1 },
      { bucket: "over_24h", count: 0 },
      { bucket: "never", count: 0 },
    ]);
  });

  it("returns an all-zero, fixed-shape result when there is no data", () => {
    const data = assembleTrends({
      window: WINDOW,
      itemRows: [],
      digestRows: [],
      sourceRows: [],
      nowMs: NOW,
    });

    expect(data.itemsTotal).toBe(0);
    expect(data.digestsTotal).toBe(0);
    expect(data.sources).toEqual([]);
    expect(data.daily).toEqual([
      { date: "2026-12-02", total: 0, bySource: {} },
      { date: "2026-12-03", total: 0, bySource: {} },
      { date: "2026-12-04", total: 0, bySource: {} },
    ]);
    expect(data.digestCadence.map((point) => point.count)).toEqual([0, 0, 0]);
    expect(data.staleness.map((bucket) => bucket.count)).toEqual([
      0, 0, 0, 0, 0,
    ]);
  });

  it("ignores rows outside the window defensively", () => {
    const data = assembleTrends({
      window: WINDOW,
      itemRows: [
        { day: "2026-12-01", source: "hackernews", count: 4 },
        { day: "2026-12-03", source: "hackernews", count: 1 },
      ],
      digestRows: [{ day: "2026-12-10", count: 2 }],
      sourceRows: [],
      nowMs: NOW,
    });

    expect(data.itemsTotal).toBe(1);
    expect(data.digestsTotal).toBe(0);
  });

  it("buckets never-refreshed sources under never", () => {
    const data = assembleTrends({
      window: WINDOW,
      itemRows: [],
      digestRows: [],
      sourceRows: [{ source: "feed:9", lastSuccessAt: null, label: null }],
      nowMs: NOW,
    });

    expect(data.staleness).toEqual([
      { bucket: "under_1h", count: 0 },
      { bucket: "1_to_6h", count: 0 },
      { bucket: "6_to_24h", count: 0 },
      { bucket: "over_24h", count: 0 },
      { bucket: "never", count: 1 },
    ]);
  });
});

describe("getTrends", () => {
  it("binds window bounds, maps rows, and excludes disabled feeds", async () => {
    const db = new StubD1({
      items: [{ day: "2026-12-04", source: "hackernews", count: 6 }],
      digests: [{ day: "2026-12-04", count: 1 }],
      sync: [
        {
          source: "hackernews",
          last_success_at: new Date(NOW - 60_000).toISOString(),
          feed_title: null,
          feed_url: null,
          feed_enabled: null,
        },
        {
          source: "feed:7",
          last_success_at: new Date(NOW - 2 * 86_400_000).toISOString(),
          feed_title: "Disabled feed",
          feed_url: "https://disabled.example/feed",
          feed_enabled: 0,
        },
      ],
    });

    const data = await getTrends(asDb(db), { days: 3 }, NOW);

    expect(data.days).toBe(3);
    expect(data.itemsTotal).toBe(6);
    expect(data.digestsTotal).toBe(1);
    expect(data.sources).toEqual([
      {
        source: "hackernews",
        label: "Hacker News",
        total: 6,
        series: [0, 0, 6],
      },
    ]);

    // Only the two bounded statements bind parameters, and both get the bounds.
    expect(db.binds).toHaveLength(2);
    expect(db.binds[0]).toEqual([WINDOW.startIso, WINDOW.endIso]);
    expect(db.binds[1]).toEqual([WINDOW.startIso, WINDOW.endIso]);

    // The disabled feed is excluded from the staleness buckets.
    expect(data.staleness.find((b) => b.bucket === "under_1h")?.count).toBe(1);
    expect(data.staleness.find((b) => b.bucket === "over_24h")?.count).toBe(0);
  });

  it("clamps an oversized days query through the repository", async () => {
    const db = new StubD1({ items: [], digests: [], sync: [] });

    const data = await getTrends(asDb(db), { days: 1000 }, NOW);

    expect(data.days).toBe(90);
    expect(data.daily).toHaveLength(90);
  });
});
