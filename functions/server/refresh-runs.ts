// Refresh receipts and their "did the queued run advance?" check.
//
// A receipt is appended to DB_ADMIN for every manual refresh. `sync_state`
// lives in DB_SIGNAL, so the advance check reads both bindings at list time.
// The pure helpers are exported so the receipt/advance semantics are testable
// without a D1 binding.

import type { RefreshRunDto } from "@shared/reads";

import { publishRefreshes } from "./queue";

/**
 * How long to wait before judging a run's sources. The queue consumer needs a
 * moment to pick the message up and write `sync_state`, so a run younger than
 * this is never flagged as "did not advance".
 */
export const DEFAULT_ADVANCE_GRACE_MS = 5 * 60 * 1000;

const RUN_COLUMNS = `
  id,
  triggered_by,
  created_at,
  sources,
  published_count,
  failed_sources
`;

interface RefreshRunRow {
  id: string;
  triggered_by: string;
  created_at: string;
  sources: string;
  published_count: number;
  failed_sources: string;
}

interface SyncStateAttemptRow {
  source: string;
  last_attempt_at: string | null;
}

/** A source's latest attempt timestamp, as recorded in DB_SIGNAL. */
export interface SourceAdvanceState {
  source: string;
  lastAttemptAt: string | null;
}

export interface RefreshRunInput {
  /** Admin email that triggered the run. */
  triggeredBy: string;
  /** Source keys the action asked to refresh. */
  sources: readonly string[];
  /** Sources whose queue send was accepted. */
  publishedCount: number;
  /** Sources whose queue send failed. */
  failedSources: readonly string[];
}

/** Parses a JSON string-array column, tolerating missing or corrupt JSON. */
export function parseStringArray(raw: string | null | undefined): string[] {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * Returns the run's sources whose `last_attempt_at` did not move past the
 * run's `created_at`. A source is "advanced" only when a refresh attempt was
 * recorded strictly after the receipt was written; a missing timestamp never
 * counts as advanced.
 *
 * Inside the grace window the result is empty: the consumer may not have
 * written `sync_state` yet, so the run is not judged prematurely.
 */
export function sourcesThatDidNotAdvance(
  run: { createdAt: string; sources: readonly string[] },
  states: readonly SourceAdvanceState[],
  nowMs: number,
  graceMs: number = DEFAULT_ADVANCE_GRACE_MS,
): string[] {
  const runMs = Date.parse(run.createdAt);
  if (!Number.isFinite(runMs)) return [];
  if (nowMs - runMs < graceMs) return [];

  const lastAttemptBySource = new Map<string, string | null>();
  for (const state of states) {
    lastAttemptBySource.set(state.source, state.lastAttemptAt);
  }

  const didNotAdvance: string[] = [];
  const seen = new Set<string>();
  for (const source of run.sources) {
    if (seen.has(source)) continue;
    seen.add(source);
    const raw = lastAttemptBySource.get(source);
    const attemptMs = raw ? Date.parse(raw) : Number.NaN;
    if (!Number.isFinite(attemptMs) || attemptMs <= runMs) {
      didNotAdvance.push(source);
    }
  }
  return didNotAdvance;
}

/**
 * Appends one receipt and returns it. `didNotAdvance` is always empty here —
 * a freshly written run is still inside the grace window by definition.
 */
export async function insertRefreshRun(
  db: D1Database,
  input: RefreshRunInput,
  nowMs: number = Date.now(),
): Promise<RefreshRunDto> {
  const id = crypto.randomUUID();
  const createdAt = new Date(nowMs).toISOString();
  const sources = [...new Set(input.sources)];
  const failedSources = [...new Set(input.failedSources)];

  await db
    .prepare(
      `INSERT INTO refresh_runs
         (id, triggered_by, created_at, sources, published_count, failed_sources)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.triggeredBy,
      createdAt,
      JSON.stringify(sources),
      input.publishedCount,
      JSON.stringify(failedSources),
    )
    .run();

  return {
    id,
    triggeredBy: input.triggeredBy,
    createdAt,
    sources,
    publishedCount: input.publishedCount,
    failedSources,
    didNotAdvance: [],
  };
}

/**
 * Publishes the refresh messages, then appends exactly one receipt. Send
 * failures are recorded on the receipt instead of aborting the write.
 */
export async function publishAndRecordRefresh(
  db: D1Database,
  queue: Queue<unknown>,
  targets: readonly string[],
  triggeredBy: string,
  nowMs: number = Date.now(),
): Promise<RefreshRunDto> {
  const { published, failedSources } = await publishRefreshes(
    queue,
    targets,
    nowMs,
  );
  return insertRefreshRun(
    db,
    {
      triggeredBy,
      sources: targets,
      publishedCount: published,
      failedSources,
    },
    nowMs,
  );
}

/** Newest-first receipts with the advance check computed at read time. */
export async function listRefreshRuns(
  dbAdmin: D1Database,
  dbSignal: D1Database,
  limit: number,
  nowMs: number = Date.now(),
): Promise<RefreshRunDto[]> {
  const [runRows, attemptRows] = await Promise.all([
    dbAdmin
      .prepare(
        `SELECT ${RUN_COLUMNS}
         FROM refresh_runs
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .bind(limit)
      .all<RefreshRunRow>(),
    dbSignal
      .prepare(`SELECT source, last_attempt_at FROM sync_state`)
      .all<SyncStateAttemptRow>(),
  ]);

  const states: SourceAdvanceState[] = attemptRows.results.map((row) => ({
    source: row.source,
    lastAttemptAt: row.last_attempt_at,
  }));

  return runRows.results.map((row) => {
    const sources = parseStringArray(row.sources);
    return {
      id: row.id,
      triggeredBy: row.triggered_by,
      createdAt: row.created_at,
      sources,
      publishedCount: row.published_count,
      failedSources: parseStringArray(row.failed_sources),
      didNotAdvance: sourcesThatDidNotAdvance(
        { createdAt: row.created_at, sources },
        states,
        nowMs,
      ),
    };
  });
}
