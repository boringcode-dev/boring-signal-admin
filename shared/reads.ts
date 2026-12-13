// Read-only DTOs shared by the SPA and the Pages Function.
//
// Almost types only: importing a type costs nothing at runtime, so the client
// bundle never pulls server code. The one runtime value is
// SUMMARY_MAX_AGE_MS, needed by both sides. The shapes mirror
// functions/server/d1-read.ts and the boring-signal D1 schema.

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

/**
 * boring-signal's summary freshness window, mirrored from its
 * core/summarize.ts (SUMMARY_MAX_AGE_MS). Kept in sync manually; both the
 * read layer and the item sheet need it.
 */
export const SUMMARY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface ItemAiSummaryDto {
  markdown: string;
  model: string;
  generatedAt: string;
  /** Within the seven-day window at read time. */
  fresh: boolean;
}

/** boring-signal's article preview blocks, narrowed for admin rendering. */
export type PreviewBlockType = "heading" | "paragraph" | "list" | "quote";

export interface PreviewSegmentDto {
  text: string;
  href?: string;
  strong?: boolean;
  em?: boolean;
  code?: boolean;
}

export interface PreviewPlainTextBlockDto {
  type: PreviewBlockType;
  text: string;
}

export interface PreviewRichTextBlockDto {
  type: PreviewBlockType;
  segments: PreviewSegmentDto[];
}

export interface PreviewCodeBlockDto {
  type: "code";
  text: string;
  language?: string;
}

export interface PreviewImageBlockDto {
  type: "image";
  src: string;
  alt: string;
  caption?: string;
}

export interface PreviewTableBlockDto {
  type: "table";
  header: boolean;
  rows: string[][];
}

export type PreviewTextBlockDto =
  PreviewPlainTextBlockDto | PreviewRichTextBlockDto;

export type PreviewBlockDto =
  | PreviewTextBlockDto
  | PreviewCodeBlockDto
  | PreviewImageBlockDto
  | PreviewTableBlockDto;

/**
 * One article's preview as served by boring-signal. `cached` reports whether
 * the admin read it from signal's edge cache without a generation call.
 */
export interface ArticlePreviewDto {
  cached: boolean;
  url: string;
  title: string | null;
  siteName: string | null;
  byline: string | null;
  publishedAt: string | null;
  readingMinutes: number | null;
  blocks: PreviewBlockDto[];
  /** Present when signal could not produce a preview. */
  reason: string | null;
}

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
  /** Stored AI summary keyed by the item's URL; null when none exists. */
  aiSummary: ItemAiSummaryDto | null;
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

/** One calendar day (UTC) of item ingestion, split by source. */
export interface TrendDay {
  /** ISO date, YYYY-MM-DD. */
  date: string;
  total: number;
  /** Item count per source key for the day; absent sources are zero. */
  bySource: Record<string, number>;
}

/** One source's ingestion over the trend window, for a sparkline. */
export interface TrendSource {
  /** Built-in key (`hackernews`) or user-feed key (`feed:<id>`). */
  source: string;
  label: string;
  /** Items from this source across the whole window. */
  total: number;
  /** One count per day in the window, oldest first. */
  series: number[];
}

/** Digests generated on one day (UTC). */
export interface DigestCadencePoint {
  /** ISO date, YYYY-MM-DD. */
  date: string;
  count: number;
}

/** How long ago a source last refreshed successfully. */
export type StalenessBucket =
  "under_1h" | "1_to_6h" | "6_to_24h" | "over_24h" | "never";

export interface StalenessBucketCount {
  bucket: StalenessBucket;
  count: number;
}

/** Bounded, read-only trend data for the dashboard charts. */
export interface TrendsDto {
  /** Effective window length after clamping (1–90). */
  days: number;
  /** Inclusive first day, YYYY-MM-DD (UTC). */
  windowStart: string;
  /** Inclusive last day, YYYY-MM-DD (UTC). */
  windowEnd: string;
  /** Every day in the window, oldest first. */
  daily: TrendDay[];
  /** Sources with at least one item in the window, largest first. */
  sources: TrendSource[];
  /** Daily digest counts, oldest first; zero-filled. */
  digestCadence: DigestCadencePoint[];
  /** Current source freshness; every bucket present, in a fixed order. */
  staleness: StalenessBucketCount[];
  /** Total items ingested in the window. */
  itemsTotal: number;
  /** Total digests generated in the window. */
  digestsTotal: number;
}
