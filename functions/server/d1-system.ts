// Read-only queries for the System page. `items` is counted from
// item_counters so the page never scans the largest table; COUNT(*) and
// column-length sums are limited to the small tables (feeds, digests,
// saved_articles, item_summaries).

import { SUMMARY_MAX_AGE_MS } from "@shared/reads";
import type {
  BindingHealthDto,
  BindingHealthStatus,
  SummaryStatsDto,
  TableUsageDto,
} from "@shared/system";

interface CountBytesRow {
  total: number;
  bytes: number;
}

interface CounterRow {
  value: number;
}

async function checkBinding(db: D1Database): Promise<BindingHealthStatus> {
  try {
    await db.prepare("SELECT 1").first();
    return "ok";
  } catch {
    return "error";
  }
}

/** Same liveness probe as /health, for both D1 bindings. */
export async function checkBindings(
  dbAdmin: D1Database,
  dbSignal: D1Database,
): Promise<BindingHealthDto> {
  const [admin, signal] = await Promise.all([
    checkBinding(dbAdmin),
    checkBinding(dbSignal),
  ]);
  return { dbAdmin: admin, dbSignal: signal };
}

/**
 * Row counts and cheap byte estimates. The byte figures are sums of stored
 * column lengths (or saved_articles.size_bytes), so they measure row payload,
 * not index overhead. `items` reports no byte estimate because measuring it
 * would require a full scan.
 */
export async function getTableUsage(db: D1Database): Promise<TableUsageDto[]> {
  const [feeds, digests, saved, summaries, items] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(LENGTH(COALESCE(url, '')) + LENGTH(COALESCE(title, ''))), 0) AS bytes
         FROM feeds`,
      )
      .first<CountBytesRow>(),
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(LENGTH(COALESCE(body_json, ''))), 0) AS bytes
         FROM digests`,
      )
      .first<CountBytesRow>(),
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(size_bytes), 0) AS bytes
         FROM saved_articles`,
      )
      .first<CountBytesRow>(),
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(LENGTH(url) + LENGTH(summary_markdown) + LENGTH(model)), 0) AS bytes
         FROM item_summaries`,
      )
      .first<CountBytesRow>(),
    db
      .prepare(`SELECT value FROM item_counters WHERE name = 'items_total'`)
      .first<CounterRow>(),
  ]);

  return [
    {
      name: "feeds",
      count: feeds?.total ?? 0,
      estimatedBytes: feeds?.bytes ?? 0,
      countSource: "count",
    },
    {
      name: "digests",
      count: digests?.total ?? 0,
      estimatedBytes: digests?.bytes ?? 0,
      countSource: "count",
    },
    {
      name: "saved_articles",
      count: saved?.total ?? 0,
      estimatedBytes: saved?.bytes ?? 0,
      countSource: "count",
    },
    {
      name: "item_summaries",
      count: summaries?.total ?? 0,
      estimatedBytes: summaries?.bytes ?? 0,
      countSource: "count",
    },
    {
      name: "items",
      count: items?.value ?? 0,
      estimatedBytes: null,
      countSource: "counter",
    },
  ];
}

interface SummaryGroupRow {
  model: string;
  total: number;
  fresh: number;
  oldest: string | null;
  newest: string | null;
}

/**
 * Aggregates the small item_summaries table: totals, freshness against the
 * same seven-day window the items read model uses, model mix, and the
 * generation date range.
 */
export async function getSummaryStats(
  db: D1Database,
  nowMs: number,
): Promise<SummaryStatsDto> {
  const cutoff = new Date(nowMs - SUMMARY_MAX_AGE_MS).toISOString();
  const { results } = await db
    .prepare(
      `SELECT model,
              COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS fresh,
              MIN(created_at) AS oldest,
              MAX(created_at) AS newest
       FROM item_summaries
       GROUP BY model`,
    )
    .bind(cutoff)
    .all<SummaryGroupRow>();

  let total = 0;
  let fresh = 0;
  let oldestAt: string | null = null;
  let newestAt: string | null = null;
  const models: { model: string; count: number }[] = [];

  for (const row of results) {
    total += row.total;
    fresh += row.fresh;
    models.push({ model: row.model, count: row.total });
    if (row.oldest !== null && (oldestAt === null || row.oldest < oldestAt)) {
      oldestAt = row.oldest;
    }
    if (row.newest !== null && (newestAt === null || row.newest > newestAt)) {
      newestAt = row.newest;
    }
  }

  return { total, fresh, stale: total - fresh, models, oldestAt, newestAt };
}
