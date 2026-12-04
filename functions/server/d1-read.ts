// Thin, read-only SQL repository over boring-signal's D1 (DB_SIGNAL).
//
// Every parameter is bound; no user input is ever interpolated into SQL. The
// queries mirror boring-signal's own read paths so the admin sees the same
// rows the product does.

import type {
  DashboardSummary,
  DigestDto,
  DigestSummary,
  ItemDto,
  ItemPage,
  ItemSort,
  SavedUsageRow,
  SourceHealthDto,
  SourceKind,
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
  items.source_rank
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

function itemRowToDto(row: ItemRow): ItemDto {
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
      .prepare(`SELECT id, url, title, enabled FROM feeds ORDER BY id ASC`)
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
    const label = (feed.title ?? "").trim() || feed.url;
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
       ${join}
       ${where}
       ${order}
       LIMIT ? OFFSET ?`,
    )
    .bind(...args, limit + 1, offset)
    .all<ItemRow>();

  const hasMore = results.length > limit;
  return {
    items: results.slice(0, limit).map(itemRowToDto),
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
