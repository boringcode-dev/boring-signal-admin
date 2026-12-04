import {
  REFRESH_MESSAGE_VERSION,
  type RefreshQueueMessage,
} from "@shared/contracts";

/** Sources boring-signal registers by default (core/sources/index.ts). */
export const BUILT_IN_SOURCES = [
  "hackernews",
  "github",
  "huggingface",
] as const;

/**
 * Builds the version-1 message boring-signal's queue consumer accepts. A
 * fresh `runId` makes the admin action settle like its own cron run,
 * including the maintenance Workflow that follows a completed run.
 */
export function refreshMessage(
  source: string,
  nowMs: number = Date.now(),
): RefreshQueueMessage {
  return {
    version: REFRESH_MESSAGE_VERSION,
    source,
    runId: nowMs,
    weekly: false,
  };
}

/** The configured source keys: built-ins plus every enabled user feed. */
export async function listConfiguredSources(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare(`SELECT id FROM feeds WHERE enabled = 1 ORDER BY id ASC`)
    .all<{ id: number }>();
  return [...BUILT_IN_SOURCES, ...results.map((row) => `feed:${row.id}`)];
}

export interface PublishResult {
  published: number;
  /** Sources whose message the queue accepted. */
  sources: string[];
  /** Sources whose send threw; returned so the receipt can record them. */
  failedSources: string[];
}

/**
 * Publishes one refresh message per source. A send failure is reported, not
 * thrown: the caller returns what was accepted and records the rest on the
 * run receipt, while boring-signal's next cron tick retries them.
 */
export async function publishRefreshes(
  queue: Queue<unknown>,
  sources: readonly string[],
  nowMs: number = Date.now(),
): Promise<PublishResult> {
  const accepted: string[] = [];
  const failed: string[] = [];
  for (const source of sources) {
    try {
      await queue.send(refreshMessage(source, nowMs));
      accepted.push(source);
    } catch (error) {
      failed.push(source);
      console.error(
        JSON.stringify({
          event: "refresh_publish_failed",
          source,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }
  return {
    published: accepted.length,
    sources: accepted,
    failedSources: failed,
  };
}
