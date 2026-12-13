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
  name: "feeds" | "digests" | "saved_articles" | "item_summaries" | "items";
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

/** One row of the budget table that Cloudflare analytics can measure. */
export type AnalyticsMetric =
  | "rowsRead"
  | "rowsWritten"
  | "storageBytes"
  | "queueOperations"
  | "workerRequests"
  | "aiNeurons";

export interface AnalyticsUsageDto {
  /** Null when that metric's query failed; see `unavailable` for why. */
  rowsRead: number | null;
  rowsWritten: number | null;
  /** Total D1 storage across the account, when the API reports it. */
  storageBytes: number | null;
  /** Queue billable operations in the window, when reported. */
  queueOperations: number | null;
  /** Pages Functions requests in the window, when reported. */
  workerRequests: number | null;
  /** Workers AI neurons consumed in the window, when reported. */
  aiNeurons: number | null;
}

export type AnalyticsStatus = "not_configured" | "ok" | "error";

export interface AnalyticsDto {
  status: AnalyticsStatus;
  /** Why no metric could be measured; null when at least one succeeded. */
  reason: string | null;
  window: AnalyticsWindowDto;
  /** Null only when nothing could be measured. */
  usage: AnalyticsUsageDto | null;
  /** Per-metric reason, so one unavailable value does not hide the rest. */
  unavailable: Partial<Record<AnalyticsMetric, string>>;
}

/** Freshness and model mix of boring-signal's stored AI summaries. */
export interface SummaryStatsDto {
  total: number;
  /** Within the seven-day window at read time. */
  fresh: number;
  stale: number;
  /** One entry per distinct model, in the query's natural order. */
  models: { model: string; count: number }[];
  oldestAt: string | null;
  newestAt: string | null;
}

/** Percentage of any free-tier limit at which admins are alerted. */
export interface BudgetAlertDto {
  thresholdPct: number;
}

export interface SystemOverviewDto {
  config: SystemConfigDto;
  tables: TableUsageDto[];
  summaries: SummaryStatsDto;
  bindings: BindingHealthDto;
  build: BuildInfoDto;
  analytics: AnalyticsDto;
  budgetAlert: BudgetAlertDto;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export interface AnalyticsWindow {
  since: string;
  until: string;
}

/** Fixed 24-hour analytics window ending at `nowMs`. */
export function analyticsWindow(nowMs: number): AnalyticsWindow {
  return {
    since: new Date(nowMs - DAY_MS).toISOString(),
    until: new Date(nowMs).toISOString(),
  };
}

/** Cloudflare free-tier limits this project is designed around
 * (docs/PROPOSAL.md). Rendered as the reference column of the budget card. */
export const FREE_TIER_LIMITS = {
  d1StorageBytes: 5 * 1024 * 1024 * 1024,
  d1RowsReadPerDay: 5_000_000,
  d1RowsWrittenPerDay: 100_000,
  queueOperationsPerDay: 10_000,
  workerRequestsPerDay: 100_000,
  aiNeuronsPerDay: 10_000,
} as const;
