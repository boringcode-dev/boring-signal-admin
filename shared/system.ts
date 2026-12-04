// Read-only DTOs for the System page. Shared by the SPA and the Pages
// Function; the free-tier reference limits are static values the SPA renders
// without an extra round-trip.

export type BindingHealthStatus = "ok" | "error";

export interface StalenessSloDto {
  source: string;
  maxStalenessMs: number;
}

export interface SystemConfigDto {
  maxFeedsPerInstance: number;
  /** Per-source freshness SLOs for the built-in sources. */
  stalenessSlo: StalenessSloDto[];
  /** SLO applied to any source without an explicit entry. */
  stalenessFallbackMs: number;
  betterAuthUrl: string;
  environment: string | null;
}

export type TableCountSource = "count" | "counter";

export interface TableUsageDto {
  name: "feeds" | "digests" | "saved_articles" | "items";
  count: number;
  /**
   * Bytes measured from stored column lengths. Null for `items`, which is
   * counted from `item_counters` and never scanned.
   */
  estimatedBytes: number | null;
  /** `count` is COUNT(*) on a small table; `counter` reads item_counters. */
  countSource: TableCountSource;
}

export interface BindingHealthDto {
  dbAdmin: BindingHealthStatus;
  dbSignal: BindingHealthStatus;
}

export interface BuildInfoDto {
  commitSha: string | null;
  branch: string | null;
  url: string | null;
  /** Set only when the deployment exports a commit/build timestamp. */
  builtAt: string | null;
}

export interface AnalyticsWindowDto {
  since: string;
  until: string;
}

export interface AnalyticsUsageDto {
  rowsRead: number;
  rowsWritten: number;
  /** Total D1 storage across the account, when the API reports it. */
  storageBytes: number | null;
  /** Queue billable operations in the window, when reported. */
  queueOperations: number | null;
}

export type AnalyticsStatus = "not_configured" | "ok" | "error";

export interface AnalyticsDto {
  status: AnalyticsStatus;
  /** Why analytics is unavailable; null on success. */
  reason: string | null;
  window: AnalyticsWindowDto;
  usage: AnalyticsUsageDto | null;
}

export interface SystemOverviewDto {
  config: SystemConfigDto;
  tables: TableUsageDto[];
  bindings: BindingHealthDto;
  build: BuildInfoDto;
  analytics: AnalyticsDto;
}

/** Cloudflare free-tier limits this project is designed around
 * (docs/PROPOSAL.md). Rendered as the reference column of the budget card. */
export const FREE_TIER_LIMITS = {
  d1StorageBytes: 5 * 1024 * 1024 * 1024,
  d1RowsReadPerDay: 5_000_000,
  d1RowsWrittenPerDay: 100_000,
  queueOperationsPerDay: 10_000,
  workerRequestsPerDay: 100_000,
} as const;
