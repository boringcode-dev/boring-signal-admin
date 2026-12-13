// Free-tier budget alert contracts shared by the SPA, the Pages Function, and
// the scheduled alerts Worker. The email builder is pure and deliberately
// mirrors workers/alerts/src/template.ts: inline styles and table layout keep
// it intact across email clients that strip <style> and drop flexbox/grid.

import { z } from "zod";

import {
  FREE_TIER_LIMITS,
  type AnalyticsMetric,
  type AnalyticsUsageDto,
} from "./system";

/** Setting key inside DB_ADMIN.admin_settings. */
export const BUDGET_ALERT_THRESHOLD_KEY = "budget_alert_threshold_pct";

/** Percent of any free-tier limit that alerts admins until changed. */
export const DEFAULT_BUDGET_ALERT_THRESHOLD_PCT = 75;

/** The UI offers 0, 5, 10, ... 100. */
export const BUDGET_ALERT_THRESHOLD_STEP = 5;
export const MIN_BUDGET_ALERT_THRESHOLD_PCT = 0;
export const MAX_BUDGET_ALERT_THRESHOLD_PCT = 100;

export const budgetAlertThresholdSchema = z.object({
  thresholdPct: z
    .number()
    .int()
    .min(MIN_BUDGET_ALERT_THRESHOLD_PCT)
    .max(MAX_BUDGET_ALERT_THRESHOLD_PCT)
    .multipleOf(BUDGET_ALERT_THRESHOLD_STEP),
});

export type BudgetValueFormat = "count" | "bytes";

export interface BudgetMetricDefinition {
  metric: AnalyticsMetric;
  label: string;
  limit: number;
  format: BudgetValueFormat;
}

/** Reference limits rendered by the System page and checked by the Worker. */
export const BUDGET_METRICS: readonly BudgetMetricDefinition[] = [
  {
    metric: "rowsRead",
    label: "D1 rows read",
    limit: FREE_TIER_LIMITS.d1RowsReadPerDay,
    format: "count",
  },
  {
    metric: "rowsWritten",
    label: "D1 rows written",
    limit: FREE_TIER_LIMITS.d1RowsWrittenPerDay,
    format: "count",
  },
  {
    metric: "queueOperations",
    label: "Queue operations",
    limit: FREE_TIER_LIMITS.queueOperationsPerDay,
    format: "count",
  },
  {
    metric: "workerRequests",
    label: "Worker requests",
    limit: FREE_TIER_LIMITS.workerRequestsPerDay,
    format: "count",
  },
  {
    metric: "aiNeurons",
    label: "Workers AI neurons",
    limit: FREE_TIER_LIMITS.aiNeuronsPerDay,
    format: "count",
  },
  {
    metric: "storageBytes",
    label: "D1 storage",
    limit: FREE_TIER_LIMITS.d1StorageBytes,
    format: "bytes",
  },
];

/**
 * Parses a stored threshold. Missing, malformed, out-of-range, or non-step
 * values fall back to the default rather than disabling alerting.
 */
export function parseBudgetAlertThreshold(
  raw: string | null | undefined,
): number {
  if (typeof raw !== "string") return DEFAULT_BUDGET_ALERT_THRESHOLD_PCT;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return DEFAULT_BUDGET_ALERT_THRESHOLD_PCT;
  const pct = Number(trimmed);
  if (
    !Number.isSafeInteger(pct) ||
    pct < MIN_BUDGET_ALERT_THRESHOLD_PCT ||
    pct > MAX_BUDGET_ALERT_THRESHOLD_PCT ||
    pct % BUDGET_ALERT_THRESHOLD_STEP !== 0
  ) {
    return DEFAULT_BUDGET_ALERT_THRESHOLD_PCT;
  }
  return pct;
}

export interface BudgetAlertItem {
  metric: AnalyticsMetric;
  label: string;
  format: BudgetValueFormat;
  observed: number;
  limit: number;
  /** observed / limit × 100. */
  percent: number;
}

/**
 * Resources whose measured usage reached the threshold. A metric the
 * analytics API could not measure is skipped rather than treated as zero,
 * and zero usage never alerts (so a 0% threshold means "any usage").
 */
export function budgetAlertItems(
  usage: AnalyticsUsageDto | null,
  thresholdPct: number,
): BudgetAlertItem[] {
  if (!usage) return [];

  const items: BudgetAlertItem[] = [];
  for (const definition of BUDGET_METRICS) {
    const observed = usage[definition.metric];
    if (observed === null || !Number.isFinite(observed) || observed <= 0) {
      continue;
    }
    const percent = (observed / definition.limit) * 100;
    if (percent < thresholdPct) continue;
    items.push({
      metric: definition.metric,
      label: definition.label,
      format: definition.format,
      observed,
      limit: definition.limit,
      percent,
    });
  }
  return items;
}

function metricDefinition(metric: AnalyticsMetric): BudgetMetricDefinition {
  const definition = BUDGET_METRICS.find((entry) => entry.metric === metric);
  if (!definition) throw new Error(`unknown budget metric: ${metric}`);
  return definition;
}

function sampleItem(metric: AnalyticsMetric, pct: number): BudgetAlertItem {
  const definition = metricDefinition(metric);
  const observed = Math.round((definition.limit * pct) / 100);
  return {
    metric,
    label: definition.label,
    format: definition.format,
    observed,
    limit: definition.limit,
    percent: (observed / definition.limit) * 100,
  };
}

/**
 * Example resources for the "send test email" action. Both percentages sit
 * above the threshold so the sample shows the real alert layout even when
 * live usage is quiet.
 */
export function sampleBudgetAlertItems(
  thresholdPct: number,
): BudgetAlertItem[] {
  const firstPct = Math.min(
    MAX_BUDGET_ALERT_THRESHOLD_PCT,
    Math.max(80, thresholdPct + 10),
  );
  const secondPct = Math.min(
    MAX_BUDGET_ALERT_THRESHOLD_PCT,
    Math.max(thresholdPct + 5, firstPct - 5),
  );
  return [
    sampleItem("rowsRead", firstPct),
    sampleItem("workerRequests", secondPct),
  ];
}

export function formatBudgetValue(
  value: number,
  format: BudgetValueFormat,
): string {
  if (format === "bytes") {
    const gb = value / 1024 ** 3;
    if (gb >= 1) return `${gb.toFixed(gb >= 10 ? 0 : 1)} GB`;
    return `${(value / 1024 ** 2).toFixed(1)} MB`;
  }
  return Math.round(value).toLocaleString("en-US");
}

export function formatBudgetPercent(percent: number): string {
  return percent >= 10 ? `${Math.round(percent)}%` : `${percent.toFixed(1)}%`;
}

export interface BudgetAlertEmailContent {
  subject: string;
  text: string;
  html: string;
}

export interface BudgetAlertTestDto {
  sentTo: string;
  thresholdPct: number;
}

const APP_URL = "https://admin.signal.boringcode.dev";
const BRAND_ORANGE = "#f97316";
const BRAND_RED = "#dc2626";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function detailRow(item: BudgetAlertItem): string {
  const value = `${formatBudgetValue(item.observed, item.format)} of ${formatBudgetValue(
    item.limit,
    item.format,
  )} (${formatBudgetPercent(item.percent)})`;
  return `<tr>
<td valign="top" style="padding:3px 12px 3px 0;font-size:13px;line-height:1.6;color:#71717a;white-space:nowrap;">${escapeHtml(item.label)}</td>
<td style="padding:3px 0;font-size:13px;line-height:1.6;color:#18181b;font-weight:600;">${escapeHtml(value)}</td>
</tr>`;
}

/**
 * Builds the subject and body for a budget alert. `sample` marks the test
 * email sent from the System page, whose values are examples rather than a
 * live crossing.
 */
export function buildBudgetAlertEmail(
  items: readonly BudgetAlertItem[],
  thresholdPct: number,
  options: { sample?: boolean } = {},
): BudgetAlertEmailContent {
  const sample = options.sample ?? false;
  const overLimit = items.some((item) => item.percent >= 100);
  const accent = overLimit ? BRAND_RED : BRAND_ORANGE;
  const tint = overLimit ? "#fef2f2" : "#fff7ed";
  const tintBorder = overLimit ? "#fecaca" : "#fed7aa";
  const chip = overLimit ? "#991b1b" : "#9a3412";
  const chipLabel = overLimit ? "Limit exceeded" : "Threshold reached";
  const title = overLimit
    ? "Free-tier limit exceeded"
    : "Free-tier budget alert";

  const intro = sample
    ? `This is a sample of the alert you will receive when a resource crosses ${thresholdPct}% of its Cloudflare free-tier limit. The values below are examples.`
    : `Usage crossed the ${thresholdPct}% free-tier alert threshold.`;

  const first = items[0];
  const headline = !first
    ? "No resources above threshold"
    : items.length === 1
      ? `${first.label} at ${formatBudgetPercent(first.percent)}`
      : `${items.length} resources above ${thresholdPct}%`;

  const subject = sample
    ? "signal. Admin - Sample free-tier budget alert"
    : !first
      ? "signal. Admin - Free-tier budget alert"
      : items.length === 1
        ? `signal. Admin - Free-tier budget at ${formatBudgetPercent(first.percent)}: ${first.label}`
        : `signal. Admin - Free-tier budget alert: ${items.length} resources`;

  const note = sample
    ? "This is a sample. It was sent from the System page using example values; live alerts list only the resources that crossed your threshold."
    : "Checked hourly. Each resource emails once when it crosses the threshold and resets when usage falls back below it.";

  const text = [
    sample
      ? "signal. Admin - Sample free-tier budget alert"
      : "signal. Admin - Free-tier budget alert",
    "",
    intro,
    "",
    ...items.map(
      (item) =>
        `${item.label}: ${formatBudgetValue(item.observed, item.format)} of ${formatBudgetValue(
          item.limit,
          item.format,
        )} (${formatBudgetPercent(item.percent)})`,
    ),
    "",
    note,
    "",
    `Open the system status: ${APP_URL}/system`,
    "",
    "You're receiving this because you're an admin of signal. Admin. Sent by the free-tier budget monitor.",
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${escapeHtml(chipLabel)}: ${escapeHtml(headline)}. ${escapeHtml(intro)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f5;">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;width:100%;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:16px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <tr><td style="height:4px;line-height:0;font-size:0;background-color:${accent};">&nbsp;</td></tr>
        <tr>
          <td style="padding:32px 32px 0;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td valign="middle" style="padding-right:10px;">
                  <img src="${APP_URL}/icon-192.png" width="32" height="32" alt="signal." style="display:block;border:0;border-radius:8px;">
                </td>
                <td valign="middle" style="font-size:16px;font-weight:600;color:#18181b;letter-spacing:-0.01em;">signal<span style="color:#71717a;font-weight:500;">. Admin</span></td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px 0;">
            <h1 style="margin:0;font-size:24px;line-height:1.25;font-weight:700;color:#18181b;letter-spacing:-0.02em;">${escapeHtml(title)}</h1>
            <p style="margin:8px 0 0;font-size:15px;line-height:1.6;color:#52525b;">${escapeHtml(intro)}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="background-color:${tint};border:1px solid ${tintBorder};border-radius:12px;padding:20px;">
                  <div style="font-size:11px;line-height:1;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${chip};">${escapeHtml(chipLabel)}</div>
                  <div style="margin-top:6px;font-size:20px;line-height:1.3;font-weight:700;color:#18181b;letter-spacing:-0.01em;">${escapeHtml(headline)}</div>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 32px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="background-color:#fafafa;border:1px solid #f4f4f5;border-radius:10px;padding:14px 16px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                    ${items.map(detailRow).join("\n                    ")}
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="background-color:#fafafa;border:1px solid #f4f4f5;border-radius:10px;padding:14px 16px;font-size:13px;line-height:1.6;color:#52525b;">
                  ${escapeHtml(note)}
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px 0;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td align="center" style="background-color:#18181b;border-radius:10px;">
                  <a href="${APP_URL}/system" style="display:inline-block;padding:12px 22px;font-size:14px;line-height:1;font-weight:600;color:#ffffff;text-decoration:none;">Open system status</a>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px 32px;">
            <div style="border-top:1px solid #e4e4e7;padding-top:18px;font-size:12px;line-height:1.6;color:#a1a1aa;">
              You're receiving this because you're an admin of signal. Admin. Sent by the free-tier budget monitor.
            </div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  return { subject, text, html };
}
