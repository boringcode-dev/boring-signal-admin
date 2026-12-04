// Pure alert decisions and email content. Kept free of D1 and fetch so the
// hourly Worker's transition rules can be unit-tested without bindings.

import type { SourceHealth, SourceHealthState } from "./health";

export type AlertKind = "degraded" | "stalled" | "recovered";

export type AlertDecision =
  | {
      notify: false;
      kind: null;
      previousState: SourceHealthState | null;
      nextState: SourceHealthState;
    }
  | {
      notify: true;
      kind: AlertKind;
      previousState: SourceHealthState | null;
      nextState: SourceHealthState;
    };

function isUnhealthy(
  state: SourceHealthState | null,
): state is "degraded" | "stalled" {
  return state === "degraded" || state === "stalled";
}

/**
 * Edge-triggers alerts at the healthy/unhealthy boundary.
 *
 * - `ok` (or no stored state) → `degraded` / `stalled`: notify once.
 * - `degraded` / `stalled` → `ok`: recovery notification.
 * - Movement within the unhealthy range (`degraded` ↔ `stalled`) is part of
 *   the same incident and stays silent, so one incident sends one email and
 *   recovery sends the follow-up.
 * - No change: silent.
 */
export function decideAlert(
  previousState: SourceHealthState | null,
  nextState: SourceHealthState,
): AlertDecision {
  if (nextState === "ok") {
    return isUnhealthy(previousState)
      ? { notify: true, kind: "recovered", previousState, nextState }
      : { notify: false, kind: null, previousState, nextState };
  }

  if (isUnhealthy(previousState)) {
    return { notify: false, kind: null, previousState, nextState };
  }

  return { notify: true, kind: nextState, previousState, nextState };
}

export interface AlertEmailContent {
  subject: string;
  text: string;
}

function formatDuration(ms: number): string {
  const hours = ms / (60 * 60 * 1000);
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

function formatTimestamp(value: string | undefined, nowMs: number): string {
  if (!value) return "never";
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  const minutes = Math.max(0, Math.round((nowMs - parsed) / (60 * 1000)));
  if (minutes < 60) return `${value} (${minutes}m ago)`;
  return `${value} (${Math.round(minutes / 60)}h ago)`;
}

/** Builds the subject and body for one transition. */
export function buildAlertEmail(
  health: SourceHealth,
  kind: AlertKind,
  nowMs: number,
): AlertEmailContent {
  if (kind === "recovered") {
    const text = [
      "Boring Signal source recovered",
      "",
      `Source: ${health.source}`,
      "State: ok",
      `Last success: ${formatTimestamp(health.lastSuccessAt, nowMs)}`,
      `Last attempt: ${formatTimestamp(health.lastAttemptAt, nowMs)}`,
      "",
      "The source is inside its freshness SLO again.",
    ].join("\n");
    return {
      subject: `[Boring Signal] ${health.source} recovered`,
      text,
    };
  }

  const text = [
    `Boring Signal source ${kind}`,
    "",
    `Source: ${health.source}`,
    `State: ${kind}`,
    `Error kind: ${health.lastErrorKind ?? "unclassified"}`,
    `Consecutive failures: ${health.consecutiveFailures}`,
    `Last success: ${formatTimestamp(health.lastSuccessAt, nowMs)}`,
    `Last attempt: ${formatTimestamp(health.lastAttemptAt, nowMs)}`,
    `Staleness SLO: ${formatDuration(health.maxStalenessMs)}`,
    `Last error: ${health.lastError ?? "none"}`,
    "",
    "The admin reports this source as unhealthy; check the refresh logs.",
  ].join("\n");

  return {
    subject: `[Boring Signal] ${health.source} ${kind}`,
    text,
  };
}
