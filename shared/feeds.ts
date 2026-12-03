// Cross-boundary feed-management contracts shared by the SPA and the Pages
// Function. The API serializes snake_case rows into these camelCase DTOs so
// both sides agree on one shape.

export interface FeedDto {
  id: number;
  url: string;
  title: string;
  /** Homepage origin derived from the feed URL. */
  siteUrl: string;
  enabled: boolean;
  /** Last successful fetch (including a 304), ISO 8601. */
  lastFetchedAt: string | null;
  /** Latest refresh failure, truncated by boring-signal. */
  lastError: string | null;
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

export interface OpmlImportResponse {
  added: number;
  duplicates: number;
  skipped: number;
  feeds: FeedDto[];
  /** Number of created feeds whose first refresh the queue accepted. */
  refreshScheduled: number;
}
