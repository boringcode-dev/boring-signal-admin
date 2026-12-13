import { buildAlertEmail, decideAlert } from "./alerts";
import { runBudgetAlerts } from "./budget";
import { sendAlertEmail } from "./email";
import type { Env } from "./env";
import {
  deriveSourceHealth,
  isSourceHealthState,
  type SourceHealthState,
  type SyncState,
} from "./health";

interface SyncStateRow {
  source: string;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  last_error_kind: string | null;
  consecutive_failures: number | null;
  health_state: string | null;
  item_count: number | null;
}

interface AlertStateRow {
  source: string;
  last_state: string | null;
  notified_at: string | null;
}

interface AdminRow {
  email: string;
}

interface FeedRow {
  id: number;
  enabled: number;
  title: string | null;
  url: string;
}

function toSyncState(row: SyncStateRow): SyncState {
  return {
    source: row.source,
    lastAttemptAt: row.last_attempt_at,
    lastSuccessAt: row.last_success_at,
    lastError: row.last_error,
    lastErrorKind: row.last_error_kind,
    consecutiveFailures: row.consecutive_failures,
    healthState: row.health_state,
    itemCount: row.item_count,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function writeAlertState(
  db: D1Database,
  source: string,
  state: SourceHealthState,
  notifiedAt?: string,
): Promise<void> {
  if (notifiedAt) {
    await db
      .prepare(
        `INSERT INTO source_alert_state (source, last_state, notified_at)
         VALUES (?, ?, ?)
         ON CONFLICT(source) DO UPDATE SET
           last_state = excluded.last_state,
           notified_at = excluded.notified_at`,
      )
      .bind(source, state, notifiedAt)
      .run();
    return;
  }

  await db
    .prepare(
      `INSERT INTO source_alert_state (source, last_state)
       VALUES (?, ?)
       ON CONFLICT(source) DO UPDATE SET last_state = excluded.last_state`,
    )
    .bind(source, state)
    .run();
}

/**
 * One hourly pass: derive health for every stored source, email admins for
 * transitions at the healthy/unhealthy boundary, and persist the dedupe row
 * only after delivery so a failed send retries on the next tick.
 */
export async function runAlerts(env: Env, nowMs: number): Promise<void> {
  const [stateRows, adminRows, alertRows, feedRows] = await Promise.all([
    env.DB_SIGNAL.prepare(
      `SELECT source, last_attempt_at, last_success_at, last_error,
              last_error_kind, consecutive_failures, health_state, item_count
       FROM sync_state`,
    ).all<SyncStateRow>(),
    env.DB_ADMIN.prepare(
      `SELECT email FROM "user" WHERE role = 'admin'`,
    ).all<AdminRow>(),
    env.DB_ADMIN.prepare(
      `SELECT source, last_state, notified_at FROM source_alert_state`,
    ).all<AlertStateRow>(),
    env.DB_SIGNAL.prepare(
      `SELECT id, enabled, title, url FROM feeds`,
    ).all<FeedRow>(),
  ]);

  // A disabled feed is intentionally paused, so its stale sync_state must not
  // page anyone. Built-in sources are always evaluated.
  const enabledFeeds = new Set(
    feedRows.results
      .filter((feed) => feed.enabled === 1)
      .map((feed) => `feed:${feed.id}`),
  );

  // Admins recognise a feed by its title, not its row id; fall back to the
  // URL (then the key) when the title is blank, matching the admin's source
  // list.
  const feedLabels = new Map<string, string>();
  for (const feed of feedRows.results) {
    feedLabels.set(
      `feed:${feed.id}`,
      (feed.title ?? "").trim() || feed.url || `feed:${feed.id}`,
    );
  }

  const admins = [
    ...new Set(
      adminRows.results
        .map((row) => row.email.trim())
        .filter((email) => email !== ""),
    ),
  ];
  if (admins.length === 0) {
    console.warn(JSON.stringify({ event: "alerts_no_admins" }));
    return;
  }

  const alertBySource = new Map<string, AlertStateRow>();
  for (const row of alertRows.results) {
    alertBySource.set(row.source, row);
  }

  for (const row of stateRows.results) {
    if (row.source.startsWith("feed:") && !enabledFeeds.has(row.source)) {
      continue;
    }

    const syncState = toSyncState(row);
    const health = deriveSourceHealth(
      {
        key: syncState.source,
        label: feedLabels.get(syncState.source) ?? syncState.source,
      },
      syncState,
      nowMs,
    );
    const stored = alertBySource.get(health.source);
    const previousState = isSourceHealthState(stored?.last_state)
      ? stored.last_state
      : null;
    const decision = decideAlert(previousState, health.state);

    if (!decision.notify) {
      // Track movement inside an incident without touching `notified_at`. A
      // source first observed healthy needs no row: `null` already reads as
      // the healthy boundary.
      if (previousState !== null && previousState !== health.state) {
        await writeAlertState(env.DB_ADMIN, health.source, health.state);
      }
      continue;
    }

    const email = buildAlertEmail(health, decision.kind, nowMs);
    let delivered = 0;
    for (const recipient of admins) {
      try {
        await sendAlertEmail(
          env,
          recipient,
          email.subject,
          email.text,
          email.html,
        );
        delivered += 1;
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "alert_email_failed",
            source: health.source,
            recipient,
            error: errorMessage(error),
          }),
        );
      }
    }

    if (delivered === 0) {
      // Leave the stored state untouched so the next hourly run retries.
      console.error(
        JSON.stringify({
          event: "alert_not_delivered",
          source: health.source,
          state: health.state,
        }),
      );
      continue;
    }

    await writeAlertState(
      env.DB_ADMIN,
      health.source,
      health.state,
      new Date(nowMs).toISOString(),
    );
    console.log(
      JSON.stringify({
        event: "alert_sent",
        source: health.source,
        state: health.state,
        kind: decision.kind,
        recipients: delivered,
      }),
    );
  }
}

export default {
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const nowMs =
      Number.isFinite(controller.scheduledTime) && controller.scheduledTime > 0
        ? controller.scheduledTime
        : Date.now();

    // Independent checks: one failing must not silence the other.
    try {
      await runAlerts(env, nowMs);
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "source_alerts_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    try {
      await runBudgetAlerts(env, nowMs);
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "budget_alerts_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  },
};
