// Thin, read-only SQL repository over boring-signal's D1 (DB_SIGNAL).
//
// Every parameter is bound; no user input is ever interpolated into SQL. The
// queries mirror boring-signal's own read paths so the admin sees the same
// rows the product does.

import { SUMMARY_MAX_AGE_MS } from "@shared/reads";
import type {
  DashboardSummary,
  DigestCadencePoint,
  DigestDto,
  DigestSummary,
  ItemAiSummaryDto,
  ItemDto,
  ItemPage,
  ItemSort,
  SavedUsageRow,
  SourceHealthDto,
  SourceKind,
  StalenessBucket,
  StalenessBucketCount,
  TrendDay,
  TrendSource,
  TrendsDto,
} from "@shared/reads";

import {
  deriveSourceHealth,
  type SourceHealth,
  type SyncState,
} from "./health";
import { BUILT_IN_SOURCES } from "./queue";

/** Built-in source keys are stable; only their display labels live here. */
const BUILT_IN_LABELS: Readonly<Record<string, string>> = {
  hackernews: "Hacker News",
  github: "GitHub Trending",
  huggingface: "Hugging Face Papers",
};

interface FeedRow {
  id: number;
  url: string;
  title: string | null;
  title_override: string | null;
  enabled: number;
}

interface SyncStateRow {
  source: string;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  last_error_kind: string | null;
  consecutive_failures: number | null;
  health_state: string | null;
  item_count: number | null;
}

interface ItemRow {
  id: number;
  source: string;
  external_id: string;
  title: string;
  url: string;
  summary: string | null;
  author: string | null;
  score: number | null;
  comments_url: string | null;
  published_at: string | null;
  first_seen_at: string | null;
  source_rank: number | null;
  ai_summary_markdown: string | null;
  ai_summary_model: string | null;
  ai_summary_created_at: string | null;
}

interface DigestRow {
  id: number;
  window_start: string;
  window_end: string;
  body_json: string | null;
  model: string;
  created_at: string;
}

interface DigestListRow extends DigestRow {
  source_scope: string;
}

interface SavedRow {
  key_hash: string;
  article_count: number;
  total_bytes: number;
  newest_archived_at: string | null;
}

const ITEM_COLUMNS = `
  items.id,
  items.source,
  items.external_id,
  items.title,
  items.url,
  items.summary,
  items.author,
  items.score,
  items.comments_url,
  items.published_at,
  items.first_seen_at,
  items.source_rank,
  item_summaries.summary_markdown AS ai_summary_markdown,
  item_summaries.model AS ai_summary_model,
  item_summaries.created_at AS ai_summary_created_at
`;

const ITEM_ORDER = `
  coalesce(items.published_at, items.first_seen_at) DESC,
  items.first_seen_at DESC,
  items.source_rank ASC,
  items.source ASC,
  items.external_id ASC
`;

/**
 * Wraps arbitrary user input as a single FTS5 phrase. Doubling embedded
 * quotes is FTS5's escape, so operator characters in the input can never
 * change the MATCH expression's shape or make it throw.
 */
export function ftsPhrase(raw: string): string {
  return `"${raw.replace(/"/g, '""')}"`;
}

/**
 * True when a stored summary is inside boring-signal's seven-day window.
 * Null or unparseable timestamps count as stale, matching the signal side,
 * so a corrupt row is never served as fresh.
 */
export function isSummaryFresh(
  createdAt: string | null | undefined,
  nowMs: number,
): boolean {
  if (!createdAt) return false;
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return false;
  return nowMs - created < SUMMARY_MAX_AGE_MS;
}

/** Parses a stored digest body defensively: invalid JSON becomes null. */
export function parseDigestBody(
  raw: string | null | undefined,
): unknown | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/** First eight characters of a key hash plus an ellipsis. */
export function maskKey(hash: string): string {
  return `${hash.slice(0, 8)}…`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads the headline out of a parsed digest body, when one exists. */
function digestHeadline(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const headline = body.headline;
  return typeof headline === "string" && headline.trim() !== ""
    ? headline.trim()
    : null;
}

function toSyncState(row: SyncStateRow): SyncState {
  return {
    source: row.source,
    lastAttemptAt: row.last_attempt_at,
    lastSuccessAt: row.last_success_at,
    lastError: row.last_error,
    lastErrorKind: row.last_error_kind,
    consecutiveFailures: row.consecutive_failures,
    healthState: row.health_state,
    itemCount: row.item_count,
  };
}

function toSourceDto(
  health: SourceHealth,
  kind: SourceKind,
  enabled: boolean,
): SourceHealthDto {
  return {
    source: health.source,
    label: health.label,
    kind,
    enabled,
    state: health.state,
    lastAttemptAt: health.lastAttemptAt ?? null,
    lastSuccessAt: health.lastSuccessAt ?? null,
    lastError: health.lastError ?? null,
    lastErrorKind: health.lastErrorKind ?? null,
    consecutiveFailures: health.consecutiveFailures,
    maxStalenessMs: health.maxStalenessMs,
    stale: health.stale,
  };
}

function itemRowToDto(row: ItemRow, nowMs: number): ItemDto {
  const aiSummary: ItemAiSummaryDto | null =
    row.ai_summary_created_at === null
      ? null
      : {
          markdown: row.ai_summary_markdown ?? "",
          model: row.ai_summary_model ?? "",
          generatedAt: row.ai_summary_created_at,
          fresh: isSummaryFresh(row.ai_summary_created_at, nowMs),
        };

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
    aiSummary,
  };
}

/** Minimal item lookup for routes that act on one stored item (previews). */
export interface ItemLookup {
  id: number;
  url: string;
  title: string;
}

export async function getItemById(
  db: D1Database,
  id: number,
): Promise<ItemLookup | null> {
  return db
    .prepare(`SELECT id, url, title FROM items WHERE id = ?`)
    .bind(id)
    .first<ItemLookup>();
}

function latestDigestSummary(row: DigestRow): DigestSummary {
  return {
    id: row.id,
    windowStart: row.window_start,
    windowEnd: row.window_end,
    headline: digestHeadline(parseDigestBody(row.body_json)),
    model: row.model,
    createdAt: row.created_at,
  };
}

/**
 * One row per built-in source plus one per user feed, merged with the stored
 * sync state and derived at `nowMs`. Disabled feeds are reported as
 * `disabled` rather than derived, since they are intentionally not refreshed.
 */
export async function listSources(
  db: D1Database,
  nowMs: number,
): Promise<SourceHealthDto[]> {
  const [feeds, states] = await Promise.all([
    db
      .prepare(
        `SELECT id, url, title, title_override, enabled FROM feeds ORDER BY sort_order ASC, id ASC`,
      )
      .all<FeedRow>(),
    db
      .prepare(
        `SELECT source, last_attempt_at, last_success_at, last_error,
                last_error_kind, consecutive_failures, health_state, item_count
         FROM sync_state`,
      )
      .all<SyncStateRow>(),
  ]);

  const stateBySource = new Map<string, SyncState>();
  for (const row of states.results) {
    stateBySource.set(row.source, toSyncState(row));
  }

  const out: SourceHealthDto[] = [];
  for (const source of BUILT_IN_SOURCES) {
    const health = deriveSourceHealth(
      { key: source, label: BUILT_IN_LABELS[source] ?? source },
      stateBySource.get(source),
      nowMs,
    );
    out.push(toSourceDto(health, "builtin", true));
  }

  for (const feed of feeds.results) {
    const key = `feed:${feed.id}`;
    const label =
      (feed.title_override ?? "").trim() ||
      (feed.title ?? "").trim() ||
      feed.url;
    const enabled = feed.enabled === 1;
    const health = deriveSourceHealth(
      { key, label },
      stateBySource.get(key),
      nowMs,
    );
    const dto = toSourceDto(health, "feed", enabled);
    if (!enabled) {
      dto.state = "disabled";
      dto.stale = false;
    }
    out.push(dto);
  }

  return out;
}

export async function getDashboard(
  db: D1Database,
  nowMs: number,
): Promise<DashboardSummary> {
  const [itemsTotalRow, feedsRow, latestDigestRow, sources] = await Promise.all(
    [
      db
        .prepare(`SELECT value FROM item_counters WHERE name = 'items_total'`)
        .first<{ value: number }>(),
      db
        .prepare(
          `SELECT COUNT(*) AS total, COALESCE(SUM(enabled), 0) AS enabled
           FROM feeds`,
        )
        .first<{ total: number; enabled: number }>(),
      db
        .prepare(
          `SELECT id, window_start, window_end, body_json, model, created_at
           FROM digests
           ORDER BY window_end DESC, id DESC
           LIMIT 1`,
        )
        .first<DigestRow>(),
      listSources(db, nowMs),
    ],
  );

  return {
    itemsTotal: itemsTotalRow?.value ?? 0,
    feedsTotal: feedsRow?.total ?? 0,
    feedsEnabled: feedsRow?.enabled ?? 0,
    sourcesHealthy: sources.filter((source) => source.state === "ok").length,
    sourcesAttention: sources.filter(
      (source) => source.state === "degraded" || source.state === "stalled",
    ).length,
    latestDigest: latestDigestRow ? latestDigestSummary(latestDigestRow) : null,
  };
}

/** A validated item time bound: a normalized UTC instant plus comparison mode. */
export interface ItemTimeBound {
  /** Canonical ISO-8601 timestamp, comparable to stored timestamps as text. */
  value: string;
  /**
   * Date-only `to` bounds are exclusive (the midnight after the selected
   * day), so the whole selected day is included. Timestamp bounds are
   * inclusive.
   */
  exclusive: boolean;
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/;

/** Epoch ms for a real calendar date, or null for an out-of-range one. */
function utcMidnightMs(
  year: number,
  month: number,
  day: number,
): number | null {
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? ms
    : null;
}

/**
 * Validates an ISO-8601 date (`YYYY-MM-DD`) or offset timestamp and normalizes
 * it to UTC. Date-only `to` bounds become the exclusive next midnight, so a
 * `YYYY-MM-DD` range includes the whole end day regardless of time of day.
 * Returns null for malformed dates, impossible calendar days, missing
 * timezone offsets, and invalid clock values.
 */
export function parseItemTimeBound(
  raw: string,
  kind: "from" | "to",
): ItemTimeBound | null {
  const value = raw.trim();

  const dateOnly = DATE_ONLY_RE.exec(value);
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    const ms = utcMidnightMs(Number(year), Number(month), Number(day));
    if (ms === null) return null;
    if (kind === "to") {
      return {
        value: new Date(ms + 24 * 60 * 60 * 1000).toISOString(),
        exclusive: true,
      };
    }
    return { value: new Date(ms).toISOString(), exclusive: false };
  }

  const timestamp = TIMESTAMP_RE.exec(value);
  if (!timestamp) return null;
  const [, year, month, day, hour, minute, second] = timestamp;
  if (utcMidnightMs(Number(year), Number(month), Number(day)) === null) {
    return null;
  }
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second ?? "0") > 59) {
    return null;
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return { value: new Date(ms).toISOString(), exclusive: false };
}

const ITEM_TIME_EXPR = "coalesce(items.published_at, items.first_seen_at)";

const ITEM_SCORE_ORDER = `
  items.score IS NULL ASC,
  items.score DESC,
  ${ITEM_ORDER}
`;

export interface ListItemsParams {
  limit: number;
  offset: number;
  source?: string;
  q?: string;
  from?: ItemTimeBound;
  to?: ItemTimeBound;
  sort?: ItemSort;
}

/**
 * One page of items. Search uses the FTS5 index and stays relevance-first,
 * with `sort` breaking ties; the browse path is ordered by `sort` alone.
 * Source and time filters combine with search as additional AND conditions.
 * Fetches `limit + 1` rows so `hasMore` needs no COUNT.
 */
export async function listItems(
  db: D1Database,
  { limit, offset, source, q, from, to, sort = "recency" }: ListItemsParams,
): Promise<ItemPage> {
  const conditions: string[] = [];
  const args: unknown[] = [];

  const query = q?.trim();
  if (query) {
    conditions.push("items_fts MATCH ?");
    args.push(ftsPhrase(query));
  }

  const sourceFilter = source?.trim();
  if (sourceFilter) {
    conditions.push("items.source = ?");
    args.push(sourceFilter);
  }

  if (from) {
    conditions.push(`${ITEM_TIME_EXPR} >= ?`);
    args.push(from.value);
  }

  if (to) {
    conditions.push(`${ITEM_TIME_EXPR} ${to.exclusive ? "<" : "<="} ?`);
    args.push(to.value);
  }

  const join = query ? "JOIN items_fts ON items_fts.rowid = items.id" : "";
  const summaryJoin =
    "LEFT JOIN item_summaries ON item_summaries.url = items.url";
  const where =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const sortOrder = sort === "score" ? ITEM_SCORE_ORDER : ITEM_ORDER;
  const order = query
    ? `ORDER BY bm25(items_fts, 20.0, 4.0, 1.0, 1.0) ASC, ${sortOrder}`
    : `ORDER BY ${sortOrder}`;

  const { results } = await db
    .prepare(
      `SELECT ${ITEM_COLUMNS}
       FROM items
       ${summaryJoin}
       ${join}
       ${where}
       ${order}
       LIMIT ? OFFSET ?`,
    )
    .bind(...args, limit + 1, offset)
    .all<ItemRow>();

  const hasMore = results.length > limit;
  const nowMs = Date.now();
  return {
    items: results.slice(0, limit).map((row) => itemRowToDto(row, nowMs)),
    hasMore,
    limit,
    offset,
  };
}

export interface PageParams {
  limit: number;
  offset: number;
}

export async function listDigests(
  db: D1Database,
  { limit, offset }: PageParams,
): Promise<DigestDto[]> {
  const { results } = await db
    .prepare(
      `SELECT id, window_start, window_end, source_scope, body_json, model,
              created_at
       FROM digests
       ORDER BY window_end DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(limit, offset)
    .all<DigestListRow>();

  return results.map((row) => ({
    id: row.id,
    windowStart: row.window_start,
    windowEnd: row.window_end,
    sourceScope: row.source_scope,
    body: parseDigestBody(row.body_json),
    model: row.model,
    createdAt: row.created_at,
  }));
}

/** Per-key storage usage, newest/most expensive first. Keys are masked. */
export async function listSavedUsage(
  db: D1Database,
  limit: number,
): Promise<SavedUsageRow[]> {
  const { results } = await db
    .prepare(
      `SELECT key_hash,
              COUNT(*) AS article_count,
              COALESCE(SUM(size_bytes), 0) AS total_bytes,
              MAX(archived_at) AS newest_archived_at
       FROM saved_articles
       GROUP BY key_hash
       ORDER BY total_bytes DESC
       LIMIT ?`,
    )
    .bind(limit)
    .all<SavedRow>();

  return results.map((row) => ({
    keyHash: row.key_hash,
    maskedKey: maskKey(row.key_hash),
    articleCount: row.article_count,
    totalBytes: row.total_bytes,
    newestArchivedAt: row.newest_archived_at,
  }));
}

// ---------------------------------------------------------------------------
// Trends
// ---------------------------------------------------------------------------

/** Default trend window. Thirty days keeps the row scan tiny on the free tier. */
export const DEFAULT_TREND_DAYS = 30;
/** Hard cap so an oversized `days` query can never fan out the scan. */
export const MAX_TREND_DAYS = 90;

const DAY_MS = 86_400_000;

/** The resolved day window and the ISO bounds the SQL queries bind. */
export interface TrendWindow {
  days: number;
  /** Every day in the window, oldest first (YYYY-MM-DD, UTC). */
  dates: string[];
  /** Inclusive lower bound for `first_seen_at` / `created_at`. */
  startIso: string;
  /** Exclusive upper bound (midnight after the final day). */
  endIso: string;
}

/** One aggregated `items` row: a day, a source, and that pair's count. */
export interface TrendItemDayRow {
  day: string;
  source: string;
  count: number;
}

/** One aggregated `digests` row: a day and its count. */
export interface TrendDigestDayRow {
  day: string;
  count: number;
}

/** A `sync_state` row joined with its feed label (null for built-ins). */
export interface TrendSourceRow {
  source: string;
  lastSuccessAt: string | null;
  label: string | null;
}

export interface AssembleTrendsInput {
  window: TrendWindow;
  itemRows: ReadonlyArray<TrendItemDayRow>;
  digestRows: ReadonlyArray<TrendDigestDayRow>;
  sourceRows: ReadonlyArray<TrendSourceRow>;
  nowMs: number;
}

/** Fixed presentation order for the staleness buckets. */
const STALENESS_BUCKETS: readonly StalenessBucket[] = [
  "under_1h",
  "1_to_6h",
  "6_to_24h",
  "over_24h",
  "never",
];

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function toCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
}

/**
 * Resolves the bounded window ending today (UTC). `days` is clamped to
 * [1, MAX_TREND_DAYS]; a non-finite value falls back to the default. The ISO
 * bounds compare lexicographically against boring-signal's ISO-8601 columns,
 * and the exclusive upper bound is tomorrow's UTC midnight.
 */
export function buildTrendWindow(days: number, nowMs: number): TrendWindow {
  const requested = Number.isFinite(days) ? days : DEFAULT_TREND_DAYS;
  const effectiveDays = Math.min(
    MAX_TREND_DAYS,
    Math.max(1, Math.trunc(requested)),
  );
  const now = new Date(nowMs);
  const todayMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const startMs = todayMs - (effectiveDays - 1) * DAY_MS;
  const dates = Array.from({ length: effectiveDays }, (_, index) =>
    utcDay(startMs + index * DAY_MS),
  );
  return {
    days: effectiveDays,
    dates,
    startIso: `${utcDay(startMs)}T00:00:00.000Z`,
    endIso: `${utcDay(todayMs + DAY_MS)}T00:00:00.000Z`,
  };
}

function stalenessBucket(
  lastSuccessAt: string | null,
  nowMs: number,
): StalenessBucket {
  const successMs = lastSuccessAt ? Date.parse(lastSuccessAt) : Number.NaN;
  if (!Number.isFinite(successMs)) return "never";
  const ageMs = Math.max(0, nowMs - successMs);
  if (ageMs < 60 * 60 * 1000) return "under_1h";
  if (ageMs < 6 * 60 * 60 * 1000) return "1_to_6h";
  if (ageMs < 24 * 60 * 60 * 1000) return "6_to_24h";
  return "over_24h";
}

/**
 * Assembles the response from already-aggregated rows. Every series is
 * zero-filled to the full window so the charts never have to reason about
 * missing days, and rows outside the window are ignored defensively.
 */
export function assembleTrends({
  window,
  itemRows,
  digestRows,
  sourceRows,
  nowMs,
}: AssembleTrendsInput): TrendsDto {
  const dateSet = new Set(window.dates);

  const countsByDay = new Map<string, Map<string, number>>();
  const totalsBySource = new Map<string, number>();
  let itemsTotal = 0;

  for (const row of itemRows) {
    if (!dateSet.has(row.day)) continue;
    const count = toCount(row.count);
    if (count === 0) continue;
    let perSource = countsByDay.get(row.day);
    if (!perSource) {
      perSource = new Map<string, number>();
      countsByDay.set(row.day, perSource);
    }
    perSource.set(row.source, (perSource.get(row.source) ?? 0) + count);
    totalsBySource.set(
      row.source,
      (totalsBySource.get(row.source) ?? 0) + count,
    );
    itemsTotal += count;
  }

  const daily: TrendDay[] = window.dates.map((date) => {
    const perSource = countsByDay.get(date);
    const bySource: Record<string, number> = {};
    let total = 0;
    if (perSource) {
      for (const [source, count] of perSource) {
        bySource[source] = count;
        total += count;
      }
    }
    return { date, total, bySource };
  });

  const labelBySource = new Map<string, string>();
  for (const row of sourceRows) {
    const label = (row.label ?? "").trim();
    labelBySource.set(row.source, label !== "" ? label : row.source);
  }

  const sources: TrendSource[] = [...totalsBySource.keys()]
    .map((source) => ({
      source,
      label: labelBySource.get(source) ?? source,
      total: totalsBySource.get(source) ?? 0,
      series: window.dates.map(
        (date) => countsByDay.get(date)?.get(source) ?? 0,
      ),
    }))
    .sort((a, b) => b.total - a.total || a.source.localeCompare(b.source));

  const digestsByDay = new Map<string, number>();
  let digestsTotal = 0;
  for (const row of digestRows) {
    if (!dateSet.has(row.day)) continue;
    const count = toCount(row.count);
    if (count === 0) continue;
    digestsByDay.set(row.day, (digestsByDay.get(row.day) ?? 0) + count);
    digestsTotal += count;
  }
  const digestCadence: DigestCadencePoint[] = window.dates.map((date) => ({
    date,
    count: digestsByDay.get(date) ?? 0,
  }));

  const bucketCounts = new Map<StalenessBucket, number>();
  for (const bucket of STALENESS_BUCKETS) bucketCounts.set(bucket, 0);
  for (const row of sourceRows) {
    const bucket = stalenessBucket(row.lastSuccessAt, nowMs);
    bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
  }
  const staleness: StalenessBucketCount[] = STALENESS_BUCKETS.map((bucket) => ({
    bucket,
    count: bucketCounts.get(bucket) ?? 0,
  }));

  return {
    days: window.days,
    windowStart: window.dates[0] ?? "",
    windowEnd: window.dates[window.dates.length - 1] ?? "",
    daily,
    sources,
    digestCadence,
    staleness,
    itemsTotal,
    digestsTotal,
  };
}

interface TrendSyncJoinRow {
  source: string;
  last_success_at: string | null;
  feed_title: string | null;
  feed_url: string | null;
  feed_enabled: number | null;
}

/** Resolves a source label and drops disabled feeds from staleness. */
function toTrendSourceRow(row: TrendSyncJoinRow): TrendSourceRow | null {
  if (row.feed_enabled === 0) return null;
  const feedLabel = (row.feed_title ?? "").trim() || row.feed_url || null;
  return {
    source: row.source,
    lastSuccessAt: row.last_success_at,
    label: BUILT_IN_LABELS[row.source] ?? feedLabel,
  };
}

export interface GetTrendsParams {
  days?: number;
}

/**
 * Bounded trend data: daily item counts by source, digest cadence, and current
 * source staleness buckets. Only three small grouped reads, all window-bounded
 * except the sync-state snapshot (one row per configured source).
 */
export async function getTrends(
  db: D1Database,
  { days }: GetTrendsParams = {},
  nowMs: number = Date.now(),
): Promise<TrendsDto> {
  const window = buildTrendWindow(days ?? DEFAULT_TREND_DAYS, nowMs);

  const [itemResult, digestResult, syncResult] = await Promise.all([
    db
      .prepare(
        `SELECT substr(first_seen_at, 1, 10) AS day, source, COUNT(*) AS count
         FROM items
         WHERE first_seen_at >= ? AND first_seen_at < ?
         GROUP BY day, source
         ORDER BY day ASC`,
      )
      .bind(window.startIso, window.endIso)
      .all<TrendItemDayRow>(),
    db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
         FROM digests
         WHERE created_at >= ? AND created_at < ?
         GROUP BY day
         ORDER BY day ASC`,
      )
      .bind(window.startIso, window.endIso)
      .all<TrendDigestDayRow>(),
    db
      .prepare(
        `SELECT sync_state.source AS source,
                sync_state.last_success_at AS last_success_at,
                CASE WHEN COALESCE(feeds.title_override, '') <> ''
                  THEN feeds.title_override ELSE feeds.title END AS feed_title,
                feeds.url AS feed_url,
                feeds.enabled AS feed_enabled
         FROM sync_state
         LEFT JOIN feeds ON sync_state.source = 'feed:' || feeds.id`,
      )
      .all<TrendSyncJoinRow>(),
  ]);

  const sourceRows: TrendSourceRow[] = [];
  for (const row of syncResult.results) {
    const mapped = toTrendSourceRow(row);
    if (mapped) sourceRows.push(mapped);
  }

  return assembleTrends({
    window,
    itemRows: itemResult.results,
    digestRows: digestResult.results,
    sourceRows,
    nowMs,
  });
}
