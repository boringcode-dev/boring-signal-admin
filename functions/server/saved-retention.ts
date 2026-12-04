// Saved-article purge and retention (issue #15).
//
// The cutoff and the two DELETE builders are pure so the retention boundary
// and the bound parameters can be asserted without a D1 binding. The service
// functions are the only code here that touches SQL, and every value is bound
// — no key hash or timestamp is ever interpolated. There is deliberately no
// default retention window: a destructive run must follow an explicit admin
// setting, never an implicit constant.

import {
  MAX_RETENTION_DAYS,
  MIN_RETENTION_DAYS,
  SAVED_RETENTION_KEY,
  type SavedPurgeResult,
} from "@shared/saved";

/** One prepared statement plus its bound values. */
export interface SavedStatement {
  sql: string;
  params: Array<string | number>;
}

export interface SavedKeySummary {
  articleCount: number;
  totalBytes: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** SQL that reads the current setting; the key is bound. */
export const RETENTION_SELECT_SQL = `SELECT value FROM admin_settings WHERE "key" = ?`;

/** SQL that inserts or replaces the setting. */
export const RETENTION_UPSERT_SQL = `
  INSERT INTO admin_settings ("key", value) VALUES (?, ?)
  ON CONFLICT("key") DO UPDATE SET value = excluded.value
`;

/**
 * Cutoff for a retention window. Rows archived strictly before the returned
 * ISO timestamp are expired; a row archived exactly at the cutoff is kept.
 * Epoch-millisecond arithmetic keeps the result UTC, independent of the host
 * timezone and daylight-saving transitions.
 */
export function retentionCutoff(days: number, nowMs: number): string {
  return new Date(nowMs - days * MS_PER_DAY).toISOString();
}

/**
 * Mirrors the SQL predicate `archived_at < cutoff`. `archived_at` is a fixed
 * width ISO-8601 UTC string, so the comparison is chronological. Rows with an
 * unparseable timestamp are kept rather than silently deleted.
 */
export function isExpired(archivedAt: string, cutoffIso: string): boolean {
  const archived = Date.parse(archivedAt);
  const cutoff = Date.parse(cutoffIso);
  if (Number.isNaN(archived) || Number.isNaN(cutoff)) return false;
  return archived < cutoff;
}

/** Deletes every archive row for one key. */
export function savedPurgeStatement(keyHash: string): SavedStatement {
  return {
    sql: `DELETE FROM saved_articles WHERE key_hash = ?`,
    params: [keyHash],
  };
}

/** Deletes every archive row older than the cutoff. */
export function savedRetentionStatement(cutoffIso: string): SavedStatement {
  return {
    sql: `DELETE FROM saved_articles WHERE archived_at < ?`,
    params: [cutoffIso],
  };
}

/** Parses a stored setting value. Anything non-numeric, non-positive, or out
 * of range is treated as "not configured" instead of a surprising window. */
export function parseRetentionDays(
  raw: string | null | undefined,
): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const days = Number(trimmed);
  return Number.isSafeInteger(days) &&
    days >= MIN_RETENTION_DAYS &&
    days <= MAX_RETENTION_DAYS
    ? days
    : null;
}

/** Current retention window, or null when it has not been configured. */
export async function getRetentionDays(db: D1Database): Promise<number | null> {
  const row = await db
    .prepare(RETENTION_SELECT_SQL)
    .bind(SAVED_RETENTION_KEY)
    .first<{ value: string }>();
  return parseRetentionDays(row?.value);
}

/** Stores the retention window. The value is validated by the route schema
 * before it reaches this function. */
export async function setRetentionDays(
  db: D1Database,
  days: number,
): Promise<void> {
  await db
    .prepare(RETENTION_UPSERT_SQL)
    .bind(SAVED_RETENTION_KEY, String(days))
    .run();
}

/** One key's row count and stored bytes, or null when the key has no rows
 * (and so cannot be addressed for purge). */
export async function getSavedKeySummary(
  db: D1Database,
  keyHash: string,
): Promise<SavedKeySummary | null> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS article_count,
              COALESCE(SUM(size_bytes), 0) AS total_bytes
       FROM saved_articles WHERE key_hash = ?`,
    )
    .bind(keyHash)
    .first<{ article_count: number; total_bytes: number }>();
  if (!row || row.article_count <= 0) return null;
  return { articleCount: row.article_count, totalBytes: row.total_bytes };
}

/** Deletes one key's archives. Returns null when the key is unknown so the
 * caller can answer 404 instead of reporting a successful no-op. */
export async function purgeSavedKey(
  db: D1Database,
  keyHash: string,
): Promise<SavedPurgeResult | null> {
  const summary = await getSavedKeySummary(db, keyHash);
  if (!summary) return null;

  const statement = savedPurgeStatement(keyHash);
  const { meta } = await db
    .prepare(statement.sql)
    .bind(...statement.params)
    .run();
  return {
    keyHash,
    deleted: meta.changes ?? summary.articleCount,
    totalBytes: summary.totalBytes,
  };
}

/** Deletes every archive older than the cutoff and returns the row count. */
export async function runSavedRetention(
  db: D1Database,
  cutoffIso: string,
): Promise<number> {
  const statement = savedRetentionStatement(cutoffIso);
  const { meta } = await db
    .prepare(statement.sql)
    .bind(...statement.params)
    .run();
  return meta.changes ?? 0;
}
