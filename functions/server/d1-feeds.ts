// D1-backed feed management, ported from boring-signal's
// platforms/cloudflare/src/repository.ts and feedsAdmin.ts. The orchestration
// functions take a structural store so the cap, dedupe, and lock-guarded
// removal behaviors run against a fake in tests; the D1 functions implement
// that store and are the only code that touches SQL.

import {
  MAX_FEEDS_PER_INSTANCE,
  type FeedMoveDirection,
} from "@shared/contracts";
import type { BulkFeedResult, FeedDto } from "@shared/feeds";

import type { OpmlFeed } from "./opml";
import { feedSiteUrlFromUrl } from "./url";

// `sort_order` is the cross-repo ordering column: the admin writes it here and
// boring-signal reads it to order custom feeds. It lives in boring-signal's D1,
// so that repository owns the migration that adds it.
const FEED_COLUMNS =
  "id, url, title, title_override, site_url, enabled, last_fetched_at, last_error, sort_order";

/** Columns read for a feed row, in the order the SELECT names them. */
export const FEED_SELECT_COLUMNS = FEED_COLUMNS;

interface FeedRow {
  id: number;
  url: string;
  title: string;
  title_override: string | null;
  site_url: string;
  enabled: number;
  last_fetched_at: string | null;
  last_error: string | null;
  sort_order: number;
}

export interface FeedEntry {
  url: string;
  title: string;
  /** Manual name that must survive refreshes; omitted for derived titles. */
  titleOverride?: string;
  siteUrl: string;
}

/** Structural store the orchestration functions depend on. */
export interface FeedStore {
  listFeeds(): Promise<FeedDto[]>;
  addFeeds(feeds: ReadonlyArray<FeedEntry>, cap: number): Promise<FeedDto[]>;
  removeFeed(id: number): Promise<boolean>;
}

export interface FeedLockStore extends FeedStore {
  acquireRefreshLock(
    source: string,
    ttlSeconds: number,
  ): Promise<string | null>;
  releaseRefreshLock(source: string, token: string): Promise<void>;
  setEnabled(id: number, enabled: boolean): Promise<FeedDto | null>;
}

/** Fields a feed update may change. `siteUrl` follows a changed URL.
 * `titleOverride` is the manual name; an empty string clears it. */
export interface FeedUpdate {
  enabled?: boolean;
  titleOverride?: string;
  url?: string;
  siteUrl?: string;
}

export type UpdateFeedOutcome =
  | { kind: "updated"; feed: FeedDto }
  | { kind: "missing" }
  | { kind: "conflict" };

export type AddFeedOutcome =
  | { kind: "created"; feed: FeedDto }
  | { kind: "existing"; feed: FeedDto }
  | { kind: "limit" };

export type RemoveFeedOutcome = "removed" | "busy" | "missing";

export interface OpmlImportSummary {
  added: number;
  duplicates: number;
  skipped: number;
  /** Created rows, in insert order, for scheduling their first refresh. */
  created: FeedDto[];
  /** Fresh full list after the import (not a pre-import snapshot). */
  feeds: FeedDto[];
}

/** One prepared-statement description, kept pure so tests can assert the
 * removal batch's exact order and bound values without a D1 binding. */
export interface StatementDescription {
  sql: string;
  params: Array<string | number>;
}

/**
 * The six deletes that remove a feed, in the order boring-signal uses:
 * items, sync_state, refresh_locks, category_sources, feeds, feed_icons. All
 * but feeds and feed_icons are keyed by the `feed:<id>` source; those two are
 * keyed by the feed id.
 */
export function feedRemovalStatements(feedId: number): StatementDescription[] {
  const source = `feed:${feedId}`;
  return [
    { sql: `DELETE FROM items WHERE source = ?`, params: [source] },
    { sql: `DELETE FROM sync_state WHERE source = ?`, params: [source] },
    { sql: `DELETE FROM refresh_locks WHERE source = ?`, params: [source] },
    { sql: `DELETE FROM category_sources WHERE source = ?`, params: [source] },
    { sql: `DELETE FROM feeds WHERE id = ?`, params: [feedId] },
    { sql: `DELETE FROM feed_icons WHERE feed_id = ?`, params: [feedId] },
  ];
}

export function rowToFeedDto(row: FeedRow): FeedDto {
  const titleOverride = (row.title_override ?? "").trim() || null;
  return {
    id: row.id,
    url: row.url,
    title: titleOverride ?? row.title,
    titleOverride,
    siteUrl: row.site_url,
    enabled: row.enabled !== 0,
    lastFetchedAt: row.last_fetched_at ?? null,
    lastError: row.last_error ?? null,
    sortOrder: row.sort_order,
  };
}

export async function listFeeds(db: D1Database): Promise<FeedDto[]> {
  const { results } = await db
    .prepare(
      `SELECT ${FEED_COLUMNS} FROM feeds ORDER BY sort_order ASC, id ASC`,
    )
    .all<FeedRow>();
  return results.map(rowToFeedDto);
}

export async function getFeed(
  db: D1Database,
  id: number,
): Promise<FeedDto | null> {
  const row = await db
    .prepare(`SELECT ${FEED_COLUMNS} FROM feeds WHERE id = ?`)
    .bind(id)
    .first<FeedRow>();
  return row ? rowToFeedDto(row) : null;
}

/**
 * Inserts feeds, enforcing the cap and URL dedupe at the write path so a
 * stale pre-read in a handler can never push the table past the cap. One
 * batch keeps an OPML import to a single D1 round trip; INSERT OR IGNORE
 * absorbs a concurrent insert of the same URL. Returns the rows that were
 * actually inserted, re-read from the table.
 */
export async function addFeeds(
  db: D1Database,
  feeds: ReadonlyArray<FeedEntry>,
  cap: number,
): Promise<FeedDto[]> {
  if (feeds.length === 0) return [];
  const existing = await db
    .prepare(`SELECT ${FEED_COLUMNS} FROM feeds`)
    .all<FeedRow>();
  const known = new Set(existing.results.map((row) => row.url));
  const available = Math.max(0, cap - existing.results.length);
  const toInsert = feeds
    .filter((feed) => !known.has(feed.url))
    .slice(0, available);
  if (toInsert.length === 0) return [];

  // New feeds go to the end of the configured order.
  let nextOrder =
    existing.results.reduce((max, row) => Math.max(max, row.sort_order), -1) +
    1;
  await db.batch(
    toInsert.map((feed) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO feeds (url, title, title_override, site_url, sort_order) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(
          feed.url,
          feed.title,
          feed.titleOverride ?? "",
          feed.siteUrl,
          nextOrder++,
        ),
    ),
  );
  const createdUrls = new Set(toInsert.map((feed) => feed.url));
  const after = await db
    .prepare(`SELECT ${FEED_COLUMNS} FROM feeds`)
    .all<FeedRow>();
  return after.results
    .filter((row) => createdUrls.has(row.url))
    .map(rowToFeedDto);
}

/** One batch of five deletes. Returns whether the feeds delete removed a row,
 * which is false when the id never existed. */
export async function removeFeed(db: D1Database, id: number): Promise<boolean> {
  const results = await db.batch(
    feedRemovalStatements(id).map((statement) =>
      db.prepare(statement.sql).bind(...statement.params),
    ),
  );
  // meta.changes of the feeds delete: 0 when the id never existed.
  return ((results[3]?.meta.changes as number | undefined) ?? 0) > 0;
}

/**
 * Acquires the per-source refresh lock the Queue consumer and the manual
 * refresh path also use. The conditional upsert is a single SQLite
 * statement, so concurrent callers cannot both win.
 */
export async function acquireRefreshLock(
  db: D1Database,
  source: string,
  ttlSeconds: number,
): Promise<string | null> {
  const nowIso = new Date().toISOString();
  const lockedUntil = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const { meta } = await db
    .prepare(
      `
      INSERT INTO refresh_locks (source, locked_until)
      VALUES (?, ?)
      ON CONFLICT(source) DO UPDATE SET locked_until = excluded.locked_until
      WHERE refresh_locks.locked_until <= ?
    `,
    )
    .bind(source, lockedUntil, nowIso)
    .run();
  return (meta.changes ?? 0) > 0 ? lockedUntil : null;
}

/** Releases the lock only when `token` is still the current holder's stamp,
 * so an expired-and-reacquired lock is never deleted by the previous owner. */
export async function releaseRefreshLock(
  db: D1Database,
  source: string,
  token: string,
): Promise<void> {
  await db
    .prepare(`DELETE FROM refresh_locks WHERE source = ? AND locked_until = ?`)
    .bind(source, token)
    .run();
}

/** Enables or disables a feed; returns the updated row, or null if missing. */
export async function setFeedEnabled(
  db: D1Database,
  id: number,
  enabled: boolean,
): Promise<FeedDto | null> {
  const { meta } = await db
    .prepare(`UPDATE feeds SET enabled = ? WHERE id = ?`)
    .bind(enabled ? 1 : 0, id)
    .run();
  if ((meta.changes ?? 0) === 0) return null;
  return getFeed(db, id);
}

/**
 * The UPDATE for a partial feed edit, kept pure so tests can assert the
 * dedupe clause and bound values without a D1 binding. A URL change adds a
 * `NOT EXISTS` guard keyed by the new URL, so a concurrent insert of the
 * same URL cannot create a duplicate row; a zero-change result then means
 * the URL belongs to another feed.
 */
export function feedUpdateStatement(
  feedId: number,
  update: FeedUpdate,
): StatementDescription {
  const assignments: string[] = [];
  const params: Array<string | number> = [];

  if (update.url !== undefined) {
    assignments.push("url = ?");
    params.push(update.url);
  }
  if (update.titleOverride !== undefined) {
    assignments.push("title_override = ?");
    params.push(update.titleOverride);
  }
  if (update.siteUrl !== undefined) {
    assignments.push("site_url = ?");
    params.push(update.siteUrl);
  }
  if (update.enabled !== undefined) {
    assignments.push("enabled = ?");
    params.push(update.enabled ? 1 : 0);
  }
  if (assignments.length === 0) {
    throw new Error("feed update requires at least one field");
  }

  params.push(feedId);
  let sql = `UPDATE feeds SET ${assignments.join(", ")} WHERE id = ?`;
  if (update.url !== undefined) {
    sql += ` AND NOT EXISTS (SELECT 1 FROM feeds WHERE url = ? AND id <> ?)`;
    params.push(update.url, feedId);
  }
  return { sql, params };
}

/**
 * Applies a partial edit. Returns `missing` when the id does not exist and
 * `conflict` when a changed URL is already owned by another feed.
 */
export async function updateFeed(
  db: D1Database,
  id: number,
  update: FeedUpdate,
): Promise<UpdateFeedOutcome> {
  const current = await getFeed(db, id);
  if (!current) return { kind: "missing" };

  const statement = feedUpdateStatement(id, update);
  const { meta } = await db
    .prepare(statement.sql)
    .bind(...statement.params)
    .run();
  if ((meta.changes ?? 0) === 0) return { kind: "conflict" };

  const feed = await getFeed(db, id);
  return feed ? { kind: "updated", feed } : { kind: "missing" };
}

export interface FeedMovePlan {
  ids: number[];
  moved: boolean;
}

/**
 * Computes the id order after a one-step move. An unknown id yields null; a
 * boundary move reports `moved: false` and leaves the order untouched.
 */
export function planFeedMove(
  feeds: ReadonlyArray<{ id: number }>,
  id: number,
  direction: FeedMoveDirection,
): FeedMovePlan | null {
  const index = feeds.findIndex((feed) => feed.id === id);
  if (index === -1) return null;

  const ids = feeds.map((feed) => feed.id);
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ids.length) return { ids, moved: false };

  [ids[index], ids[target]] = [ids[target]!, ids[index]!];
  return { ids, moved: true };
}

/** One UPDATE per feed, rewriting the whole order to 0..n-1. Kept pure so
 * tests can assert the batch without a D1 binding. */
export function feedOrderStatements(
  ids: readonly number[],
): StatementDescription[] {
  return ids.map((id, index) => ({
    sql: "UPDATE feeds SET sort_order = ? WHERE id = ?",
    params: [index, id],
  }));
}

export type MoveFeedOutcome =
  | { kind: "moved"; feeds: FeedDto[] }
  | { kind: "unchanged"; feeds: FeedDto[] }
  | { kind: "missing" };

/**
 * Swaps a feed with its neighbour. The whole order is written in one batch,
 * which also normalizes ties left by the column's default of 0.
 */
export async function moveFeed(
  db: D1Database,
  id: number,
  direction: FeedMoveDirection,
): Promise<MoveFeedOutcome> {
  const feeds = await listFeeds(db);
  const plan = planFeedMove(feeds, id, direction);
  if (!plan) return { kind: "missing" };
  if (!plan.moved) return { kind: "unchanged", feeds };

  const statements = feedOrderStatements(plan.ids);
  await db.batch(
    statements.map((statement) =>
      db.prepare(statement.sql).bind(...statement.params),
    ),
  );

  const byId = new Map(feeds.map((feed) => [feed.id, feed]));
  return {
    kind: "moved",
    feeds: plan.ids.map((feedId, index) => ({
      ...byId.get(feedId)!,
      sortOrder: index,
    })),
  };
}

/** Adapts the D1 functions to the structural store used by orchestration. */
export function d1FeedStore(db: D1Database): FeedLockStore {
  return {
    listFeeds: () => listFeeds(db),
    addFeeds: (feeds, cap) => addFeeds(db, feeds, cap),
    removeFeed: (id) => removeFeed(db, id),
    setEnabled: (id, enabled) => setFeedEnabled(db, id, enabled),
    acquireRefreshLock: (source, ttlSeconds) =>
      acquireRefreshLock(db, source, ttlSeconds),
    releaseRefreshLock: (source, token) =>
      releaseRefreshLock(db, source, token),
  };
}

/**
 * Adds one feed. `addFeeds` enforces the cap and dedupe at the write path,
 * so the outcome is decided by what was actually inserted: an empty insert
 * means either the URL already existed or the cap is full, and the URL
 * lookup tells those apart.
 */
export async function addFeedEntry(
  store: FeedStore,
  entry: FeedEntry,
  cap: number = MAX_FEEDS_PER_INSTANCE,
): Promise<AddFeedOutcome> {
  const created = await store.addFeeds([entry], cap);
  if (created.length > 0) return { kind: "created", feed: created[0]! };
  const existing = (await store.listFeeds()).find(
    (feed) => feed.url === entry.url,
  );
  return existing ? { kind: "existing", feed: existing } : { kind: "limit" };
}

/**
 * Imports parsed OPML entries. The added count comes from the rows
 * `addFeeds` actually inserted; duplicates are requests for URLs already
 * configured before the import; everything else was skipped by the cap.
 * The returned feed list is re-read after the write, so the response never
 * reports a stale snapshot.
 */
export async function importOpmlEntries(
  store: FeedStore,
  entries: readonly OpmlFeed[],
  cap: number = MAX_FEEDS_PER_INSTANCE,
): Promise<OpmlImportSummary> {
  const before = await store.listFeeds();
  const knownBefore = new Set(before.map((feed) => feed.url));
  const created = await store.addFeeds(
    entries.map((entry) => ({
      url: entry.url,
      title: entry.title,
      siteUrl: feedSiteUrlFromUrl(entry.url),
    })),
    cap,
  );
  const createdUrls = new Set(created.map((feed) => feed.url));
  const duplicates = entries.filter(
    (entry) => !createdUrls.has(entry.url) && knownBefore.has(entry.url),
  ).length;
  const added = created.length;
  return {
    added,
    duplicates,
    skipped: Math.max(0, entries.length - added - duplicates),
    created,
    feeds: await store.listFeeds(),
  };
}

/**
 * Removes a feed while holding its per-source refresh lock, so an in-flight
 * refresh can never reinsert items or a sync_state row for the deleted
 * `feed:<id>` after the delete batch. A held lock means a refresh is running
 * right now; the caller reports it as a retryable conflict.
 */
export async function removeFeedGuarded(
  store: FeedLockStore,
  feedId: number,
  lockTtlSeconds: number,
): Promise<RemoveFeedOutcome> {
  const source = `feed:${feedId}`;
  const token = await store.acquireRefreshLock(source, lockTtlSeconds);
  if (!token) return "busy";
  try {
    const removed = await store.removeFeed(feedId);
    return removed ? "removed" : "missing";
  } finally {
    try {
      // removeFeed deletes the lock row with the feed; this release only
      // cleans up when the feed was missing.
      await store.releaseRefreshLock(source, token);
    } catch {
      // The TTL releases it; nothing else to do.
    }
  }
}

/**
 * Enables or pauses each feed independently. One held refresh lock does not
 * affect the rest; the caller reports every per-feed outcome.
 */
export async function bulkSetEnabled(
  store: FeedLockStore,
  ids: readonly number[],
  enabled: boolean,
): Promise<BulkFeedResult[]> {
  const results: BulkFeedResult[] = [];
  for (const id of ids) {
    const feed = await store.setEnabled(id, enabled);
    results.push({
      id,
      outcome: feed ? (enabled ? "enabled" : "paused") : "missing",
    });
  }
  return results;
}

/**
 * Deletes each feed through the lock-guarded path, so a feed with an
 * in-flight refresh is reported as `busy` and left intact while the rest
 * are still processed.
 */
export async function bulkRemoveFeeds(
  store: FeedLockStore,
  ids: readonly number[],
  lockTtlSeconds: number,
): Promise<BulkFeedResult[]> {
  const results: BulkFeedResult[] = [];
  for (const id of ids) {
    results.push({
      id,
      outcome: await removeFeedGuarded(store, id, lockTtlSeconds),
    });
  }
  return results;
}
