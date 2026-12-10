// Cross-boundary feed-management contracts shared by the SPA and the Pages
// Function. The API serializes snake_case rows into these camelCase DTOs so
// both sides agree on one shape.

export interface FeedDto {
  id: number;
  url: string;
  /** Effective display name: the manual override when set, else the feed's
   * own title. */
  title: string;
  /** Manually entered name, null when the feed document's own title is used.
   * The refresh path never overwrites it. */
  titleOverride: string | null;
  /** Homepage origin derived from the feed URL. */
  siteUrl: string;
  enabled: boolean;
  /** Last successful fetch (including a 304), ISO 8601. */
  lastFetchedAt: string | null;
  /** Latest refresh failure, truncated by boring-signal. */
  lastError: string | null;
  /** Display position among custom feeds; lower comes first. */
  sortOrder: number;
}

export interface FeedListResponse {
  feeds: FeedDto[];
  cap: number;
  /** Slots left before the instance cap is reached. */
  remaining: number;
}

export interface AddFeedResponse {
  feed: FeedDto;
  /** True when a first refresh was accepted by the queue. */
  refreshScheduled: boolean;
}

/** Result of a server-side, non-mutating feed URL probe. */
export interface FeedPreviewResponse {
  /** The normalized URL that was fetched. */
  url: string;
  title: string;
  itemCount: number;
  format: "rss" | "atom";
}

/** One per-feed result in a bulk mutation response. */
export type BulkFeedOutcome =
  "enabled" | "paused" | "removed" | "busy" | "missing";

export interface BulkFeedResult {
  id: number;
  outcome: BulkFeedOutcome;
}

export interface BulkFeedResponse {
  results: BulkFeedResult[];
}

export interface OpmlImportResponse {
  added: number;
  duplicates: number;
  skipped: number;
  feeds: FeedDto[];
  /** Number of created feeds whose first refresh the queue accepted. */
  refreshScheduled: number;
}
