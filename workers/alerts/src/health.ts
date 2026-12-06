// Minimal copy of functions/server/health.ts, the source of truth for the
// freshness SLOs and the ok/degraded/stalled derivation. The alerting Worker
// is deployed independently from the Pages bundle, so it cannot import across
// directories cleanly; keep this table and the derivation in sync with that
// file when the SLOs or the error classifier change.

const HOUR_MS = 60 * 60 * 1000;

export type SourceErrorKind =
  "rate_limited" | "http_error" | "parse_error" | "unreachable";

export type SourceHealthState = "ok" | "degraded" | "stalled";

/** Freshness SLO per source (see functions/server/health.ts). */
export const DEFAULT_MAX_STALENESS_MS: Readonly<Record<string, number>> = {
  hackernews: 2 * HOUR_MS,
  github: 2 * HOUR_MS,
  huggingface: 26 * HOUR_MS,
};

export const DEFAULT_MAX_STALENESS_MS_FALLBACK = 2 * HOUR_MS;

export function defaultMaxStalenessMs(source: string): number {
  return DEFAULT_MAX_STALENESS_MS[source] ?? DEFAULT_MAX_STALENESS_MS_FALLBACK;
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

/** A `sync_state` row from boring-signal's D1. */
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

/** A source key (`hackernews`, `feed:<id>`) plus its display label. */
export interface HealthSource {
  key: string;
  label: string;
}

export interface SourceHealth {
  source: string;
  label: string;
  state: SourceHealthState;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  lastErrorKind?: SourceErrorKind;
  consecutiveFailures: number;
  maxStalenessMs: number;
  /** Age since the last successful refresh; null when it never succeeded. */
  ageMs: number | null;
  attemptAgeMs: number | null;
  stale: boolean;
  staleByMs: number;
  latestAttemptFailed: boolean;
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (!value || value.trim() === "") return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function deriveSourceHealth(
  source: HealthSource,
  state: SyncState | undefined,
  nowMs: number,
): SourceHealth {
  const maxStalenessMs = defaultMaxStalenessMs(source.key);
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
  // A stored error that predates the last success is cleared, mirroring the
  // admin's derivation.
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
    state: healthState,
    ...(state?.lastAttemptAt ? { lastAttemptAt: state.lastAttemptAt } : {}),
    ...(state?.lastSuccessAt ? { lastSuccessAt: state.lastSuccessAt } : {}),
    ...(lastError ? { lastError } : {}),
    ...(lastErrorKind ? { lastErrorKind } : {}),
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
