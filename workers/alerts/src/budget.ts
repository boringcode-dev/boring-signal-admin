// Hourly free-tier budget check. Shares the alerts Worker's cron and email
// transport so one deployment covers source health and spend.
//
// `budget_alert_state` (DB_ADMIN) is the dedupe: a row means the metric is
// above the threshold and an email was delivered. The row is deleted once the
// metric is measured below the threshold again, which re-arms the alert. A
// metric the analytics API could not measure this run is left untouched, so a
// transient API failure never clears an active alert.

import { loadAnalytics } from "../../../shared/analytics";
import {
  BUDGET_ALERT_THRESHOLD_KEY,
  BUDGET_METRICS,
  buildBudgetAlertEmail,
  budgetAlertItems,
  parseBudgetAlertThreshold,
} from "../../../shared/budget";
import { sendAlertEmail } from "./email";
import type { Env } from "./env";

const THRESHOLD_SELECT_SQL = `SELECT value FROM admin_settings WHERE "key" = ?`;
const STATE_SELECT_SQL = `SELECT metric FROM budget_alert_state`;
const STATE_UPSERT_SQL = `
  INSERT INTO budget_alert_state (metric, notified_at) VALUES (?, ?)
  ON CONFLICT(metric) DO UPDATE SET notified_at = excluded.notified_at
`;
const STATE_DELETE_SQL = `DELETE FROM budget_alert_state WHERE metric = ?`;
const ADMINS_SELECT_SQL = `SELECT email FROM "user" WHERE role = 'admin'`;

interface AdminRow {
  email: string;
}

interface MetricRow {
  metric: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readThreshold(db: D1Database): Promise<number> {
  const row = await db
    .prepare(THRESHOLD_SELECT_SQL)
    .bind(BUDGET_ALERT_THRESHOLD_KEY)
    .first<{ value: string }>();
  return parseBudgetAlertThreshold(row?.value);
}

async function readActiveMetrics(db: D1Database): Promise<Set<string>> {
  const { results } = await db.prepare(STATE_SELECT_SQL).all<MetricRow>();
  return new Set(results.map((row) => row.metric));
}

export async function runBudgetAlerts(env: Env, nowMs: number): Promise<void> {
  if (!env.EMAIL_API_TOKEN || !env.CF_ANALYTICS_API_TOKEN) {
    console.info(
      JSON.stringify({
        event: "budget_alerts_skipped",
        reason: "EMAIL_API_TOKEN or CF_ANALYTICS_API_TOKEN is not configured",
      }),
    );
    return;
  }

  const thresholdPct = await readThreshold(env.DB_ADMIN);
  const analytics = await loadAnalytics(
    {
      CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
      CF_ANALYTICS_API_TOKEN: env.CF_ANALYTICS_API_TOKEN,
    },
    nowMs,
  );
  if (analytics.status !== "ok" || !analytics.usage) {
    console.warn(
      JSON.stringify({
        event: "budget_analytics_unavailable",
        reason: analytics.reason,
      }),
    );
    return;
  }

  const items = budgetAlertItems(analytics.usage, thresholdPct);
  const crossing = new Set<string>(items.map((item) => item.metric));
  const measured = new Set<string>(
    BUDGET_METRICS.filter(
      (definition) => analytics.usage?.[definition.metric] != null,
    ).map((definition) => definition.metric),
  );
  const active = await readActiveMetrics(env.DB_ADMIN);

  for (const metric of active) {
    if (!measured.has(metric) || crossing.has(metric)) continue;
    await env.DB_ADMIN.prepare(STATE_DELETE_SQL).bind(metric).run();
    console.log(
      JSON.stringify({ event: "budget_alert_reset", metric, thresholdPct }),
    );
  }

  const fresh = items.filter((item) => !active.has(item.metric));
  if (fresh.length === 0) return;

  const { results: adminRows } =
    await env.DB_ADMIN.prepare(ADMINS_SELECT_SQL).all<AdminRow>();
  const admins = [
    ...new Set(
      adminRows.map((row) => row.email.trim()).filter((email) => email !== ""),
    ),
  ];
  if (admins.length === 0) {
    console.warn(JSON.stringify({ event: "budget_alert_no_admins" }));
    return;
  }

  const email = buildBudgetAlertEmail(fresh, thresholdPct);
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
          event: "budget_alert_email_failed",
          recipient,
          error: errorMessage(error),
        }),
      );
    }
  }

  if (delivered === 0) {
    // Leave the state untouched so the next hourly run retries.
    console.error(
      JSON.stringify({
        event: "budget_alert_not_delivered",
        metrics: fresh.map((item) => item.metric),
      }),
    );
    return;
  }

  const notifiedAt = new Date(nowMs).toISOString();
  for (const item of fresh) {
    await env.DB_ADMIN.prepare(STATE_UPSERT_SQL)
      .bind(item.metric, notifiedAt)
      .run();
  }
  console.log(
    JSON.stringify({
      event: "budget_alert_sent",
      metrics: fresh.map((item) => item.metric),
      thresholdPct,
      recipients: delivered,
    }),
  );
}
