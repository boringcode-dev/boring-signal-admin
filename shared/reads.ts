// Read-only DTOs shared by the SPA and the Pages Function.
//
// Types only: importing a type costs nothing at runtime, so the client bundle
// never pulls server code. The shapes mirror functions/server/d1-read.ts and
// the boring-signal D1 schema.

/** Classification of a stored refresh failure (see health.ts). */
export type SourceErrorKind =
  "rate_limited" | "http_error" | "parse_error" | "unreachable";

/** Derived per-source health. "quiet but healthy" is `ok`: item churn is not
 * a signal, only freshness and the latest attempt's outcome are. */
export type SourceHealthState = "ok" | "degraded" | "stalled";

/** A stored state plus the admin-only `disabled` state for paused feeds. */
export type SourceState = SourceHealthState | "disabled";

export type SourceKind = "builtin" | "feed";

export interface DigestSummary {
  id: number;
  windowStart: string;
  windowEnd: string;
  /** First line of the parsed body, or null when the body is unreadable. */
  headline: string | null;
  model: string;
  createdAt: string;
}

export interface DashboardSummary {
  itemsTotal: number;
  feedsTotal: number;
  feedsEnabled: number;
  /** Sources whose derived state is `ok`. */
  sourcesHealthy: number;
  /** Sources that are `degraded` or `stalled` (disabled feeds excluded). */
  sourcesAttention: number;
  latestDigest: DigestSummary | null;
}

export interface SourceHealthDto {
  /** Built-in key (`hackernews`) or user-feed key (`feed:<id>`). */
  source: string;
  label: string;
  kind: SourceKind;
  enabled: boolean;
  state: SourceState;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorKind: SourceErrorKind | null;
  consecutiveFailures: number;
  maxStalenessMs: number;
  stale: boolean;
}

/** Item browse order. Search results stay relevance-first; `sort` breaks ties. */
export const ITEM_SORT_VALUES = ["recency", "score"] as const;

export type ItemSort = (typeof ITEM_SORT_VALUES)[number];

export interface ItemDto {
  id: number;
  source: string;
  externalId: string;
  title: string;
  url: string;
  summary: string | null;
  author: string | null;
  score: number | null;
  commentsUrl: string | null;
  publishedAt: string | null;
  firstSeenAt: string | null;
  sourceRank: number | null;
}

export interface ItemPage {
  items: ItemDto[];
  hasMore: boolean;
  limit: number;
  offset: number;
}

export interface DigestDto {
  id: number;
  windowStart: string;
  windowEnd: string;
  sourceScope: string;
  /** Parsed `body_json`; null when the stored body is missing or invalid. */
  body: unknown;
  model: string;
  createdAt: string;
}

export interface SavedUsageRow {
  /**
   * Full SHA-256 hex key hash. The usage endpoint is admin-only, and the
   * purge endpoint needs an unambiguous address, so the full hash is sent;
   * the UI still renders `maskedKey`.
   */
  keyHash: string;
  /** First eight characters of the key hash, for display. */
  maskedKey: string;
  articleCount: number;
  totalBytes: number;
  newestArchivedAt: string | null;
}

export interface RefreshResult {
  /** Sources whose queue send was accepted. */
  published: number;
  sources: string[];
  /** Sources whose queue send failed; recorded on the run receipt. */
  failedSources: string[];
}

/**
 * One appended refresh receipt. `didNotAdvance` is computed when the list is
 * read: sources in the run whose `sync_state.last_attempt_at` has not moved
 * past the run's `created_at`. It stays empty until the run is older than the
 * grace window, so a just-queued run is never flagged.
 */
export interface RefreshRunDto {
  id: string;
  /** Admin email that triggered the run. */
  triggeredBy: string;
  createdAt: string;
  sources: string[];
  publishedCount: number;
  failedSources: string[];
  didNotAdvance: string[];
}
