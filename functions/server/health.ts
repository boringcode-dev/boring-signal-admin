// Source health with freshness SLOs, ported from boring-signal's
// core/health.ts. Pure functions only: the D1 repository supplies SyncState
// rows and a clock, so the derivation is identical everywhere it is used.

import type { SourceErrorKind, SourceHealthState } from "@shared/reads";

const HOUR_MS = 60 * 60 * 1000;

/** Freshness SLO per source. Hacker News and GitHub Trends are hourly feeds,
 * so two missed hourly refreshes make the data stale. Hugging Face's daily
 * papers change about once a day, so 26h leaves the daily refresh a one-hour
 * grace window. */
export const DEFAULT_MAX_STALENESS_MS: Readonly<Record<string, number>> = {
  hackernews: 2 * HOUR_MS,
  github: 2 * HOUR_MS,
  huggingface: 26 * HOUR_MS,
};

export const DEFAULT_MAX_STALENESS_MS_FALLBACK = 2 * HOUR_MS;

export function defaultMaxStalenessMs(source: string): number {
  return DEFAULT_MAX_STALENESS_MS[source] ?? DEFAULT_MAX_STALENESS_MS_FALLBACK;
}

/**
 * Parses `SIGNAL_MAX_STALENESS_HOURS` overrides, e.g.
 * `hackernews=3,github=2.5,huggingface=26`. Unrecognised entries are ignored
 * so a typo never invalidates every other override.
 */
export function parseMaxStalenessOverrides(
  raw: string | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of (raw ?? "").split(",")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    const source = part.slice(0, separator).trim().toLowerCase();
    const hours = Number.parseFloat(part.slice(separator + 1).trim());
    if (source === "" || !Number.isFinite(hours) || hours <= 0) continue;
    out[source] = Math.round(hours * HOUR_MS);
  }
  return out;
}

export function isSourceErrorKind(value: unknown): value is SourceErrorKind {
  return (
    value === "rate_limited" ||
    value === "http_error" ||
    value === "parse_error" ||
    value === "unreachable"
  );
}

export function isSourceHealthState(
  value: unknown,
): value is SourceHealthState {
  return value === "ok" || value === "degraded" || value === "stalled";
}

// Checked in this order: a 429 body can mention "error", and an HTTP error
// body can look like malformed JSON, so the narrower signals win.
const RATE_LIMITED_PATTERN =
  /\b429\b|rate[-\s]?limit|too many requests|retry[-\s]?after/i;
const HTTP_ERROR_PATTERN =
  /\bunexpected status\b|\bhttp (?:\d{3}|error)\b|\bstatus(?: code)?[:\s]+\d{3}\b|\breturned (?:an? )?(?:http )?(?:error )?(?:status )?\d{3}\b|\bupstream returned\b/i;
const PARSE_ERROR_PATTERN =
  /\bjson\b|\bparse\b|syntaxerror|unexpected token|unexpected .{0,40}payload|zero items|empty (?:body|response|payload)|invalid .{0,30}(?:payload|response|document)/i;
const UNREACHABLE_PATTERN =
  /fetch failed|network|econn(?:refused|reset|aborted)|enotfound|eai_again|etimedout|socket|connect(?:ion)? (?:error|refused|reset|lost)|dns|tls|certificate|abort|timed? ?out|timeout|unreachable|offline/i;

/**
 * Classifies a raw refresh error message. Returns undefined when the message
 * matches none of the four buckets (for example an internal D1 write
 * failure), rather than mislabelling it.
 */
export function classifySourceError(
  message: string | undefined | null,
): SourceErrorKind | undefined {
  const text = (message ?? "").trim();
  if (text === "") return undefined;
  if (RATE_LIMITED_PATTERN.test(text)) return "rate_limited";
  if (HTTP_ERROR_PATTERN.test(text)) return "http_error";
  if (PARSE_ERROR_PATTERN.test(text)) return "parse_error";
  if (UNREACHABLE_PATTERN.test(text)) return "unreachable";
  return undefined;
}

/** A `sync_state` row. Columns may be null, so every optional field accepts
 * null as well as undefined. */
export interface SyncState {
  source: string;
  lastAttemptAt?: string | null;
  lastSuccessAt?: string | null;
  lastError?: string | null;
  lastErrorKind?: string | null;
  consecutiveFailures?: number | null;
  healthState?: string | null;
  itemCount?: number | null;
}

export interface HealthSource {
  key: string;
  label: string;
  /** Optional presentation hint (a feed's favicon); passed through. */
  iconPath?: string;
}

export interface HealthConfig {
  /** Per-source overrides merged over DEFAULT_MAX_STALENESS_MS. */
  maxStalenessMs?: Readonly<Record<string, number>>;
}

export interface SourceHealth {
  source: string;
  label: string;
  /** Present when the caller supplied one (see HealthSource.iconPath). */
  iconPath?: string;
  state: SourceHealthState;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  lastErrorKind?: SourceErrorKind;
  consecutiveFailures: number;
  maxStalenessMs: number;
  /** Age since the last successful refresh; null when it never succeeded. */
  ageMs: number | null;
  /** Age since the last attempt; null when one was never recorded. */
  attemptAgeMs: number | null;
  /** True when the freshness SLO is breached (including never succeeded). */
  stale: boolean;
  /** Milliseconds past the SLO; 0 while within it. */
  staleByMs: number;
  /** Whether the most recent attempt (not the most recent success) failed. */
  latestAttemptFailed: boolean;
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (!value || value.trim() === "") return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Derives `ok` / `degraded` / `stalled` for one source.
 *
 * - `stalled`: no successful refresh, or the last success is older than the
 *   source's `max_staleness`. This is the silent-staleness signal.
 * - `degraded`: data is still inside the SLO, but the latest attempt failed,
 *   so a partial or failed refresh is never reported as healthy.
 * - `ok`: a success inside the SLO and no failed attempt since it.
 */
export function deriveSourceHealth(
  source: HealthSource,
  state: SyncState | undefined,
  nowMs: number,
  config: HealthConfig = {},
): SourceHealth {
  const maxStalenessMs =
    config.maxStalenessMs?.[source.key] ?? defaultMaxStalenessMs(source.key);
  const successMs = parseTimestamp(state?.lastSuccessAt);
  const attemptMs = parseTimestamp(state?.lastAttemptAt);
  const lastError = (state?.lastError ?? "").trim() || undefined;
  const lastErrorKind =
    state?.lastErrorKind && isSourceErrorKind(state.lastErrorKind)
      ? state.lastErrorKind
      : classifySourceError(lastError);
  const consecutiveFailures = Math.max(
    0,
    state?.consecutiveFailures ?? (lastError ? 1 : 0),
  );

  const ageMs = successMs === null ? null : Math.max(0, nowMs - successMs);
  const attemptAgeMs =
    attemptMs === null ? null : Math.max(0, nowMs - attemptMs);
  const stale = ageMs === null || ageMs > maxStalenessMs;
  // A source whose stored error predates its last success is healthy: the
  // success cleared it, and this guard also keeps hand-edited/legacy rows
  // from reading as failed forever.
  const latestAttemptFailed =
    lastError !== undefined &&
    (successMs === null || attemptMs === null || attemptMs >= successMs);

  const healthState: SourceHealthState = stale
    ? "stalled"
    : latestAttemptFailed
      ? "degraded"
      : "ok";

  return {
    source: source.key,
    label: source.label,
    ...(source.iconPath ? { iconPath: source.iconPath } : {}),
    state: healthState,
    lastAttemptAt: state?.lastAttemptAt ?? undefined,
    lastSuccessAt: state?.lastSuccessAt ?? undefined,
    lastError,
    lastErrorKind,
    consecutiveFailures,
    maxStalenessMs,
    ageMs,
    attemptAgeMs,
    stale,
    staleByMs: stale
      ? Math.max(0, (ageMs ?? maxStalenessMs) - maxStalenessMs)
      : 0,
    latestAttemptFailed,
  };
}

export function buildSourceHealthReport(
  sources: ReadonlyArray<HealthSource>,
  states: Readonly<Record<string, SyncState>>,
  nowMs: number,
  config: HealthConfig = {},
): SourceHealth[] {
  return sources.map((source) =>
    deriveSourceHealth(source, states[source.key], nowMs, config),
  );
}
