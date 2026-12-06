// Branded HTML bodies for state-change alerts. Mirrors the sign-in code email
// in functions/server/email.ts: table layout and inline styles survive email
// clients that strip <style> and drop flexbox/grid. The alerts Worker deploys
// separately from Pages, so the styling is copied rather than imported.

import type { AlertKind } from "./alerts";
import { formatDuration, formatSource, formatTimestamp } from "./format";
import type { SourceHealth, SourceHealthState } from "./health";

const APP_URL = "https://admin.signal.boringcode.dev";

const STATE_LABEL: Record<SourceHealthState, string> = {
  ok: "Healthy",
  degraded: "Degraded",
  stalled: "Stalled",
};

interface KindTheme {
  label: string;
  title: string;
  intro: string;
  accent: string;
  tint: string;
  tintBorder: string;
  chip: string;
}

// Status colors follow the admin badges: warning/orange, destructive/red,
// success/green. Everything else stays on the shared card design.
const THEME: Record<AlertKind, KindTheme> = {
  degraded: {
    label: "Degraded",
    title: "Source degraded",
    intro:
      "The latest refresh failed, but the source is still inside its freshness SLO.",
    accent: "#f97316",
    tint: "#fff7ed",
    tintBorder: "#fed7aa",
    chip: "#9a3412",
  },
  stalled: {
    label: "Stalled",
    title: "Source stalled",
    intro:
      "The source is past its freshness SLO and has not refreshed successfully.",
    accent: "#dc2626",
    tint: "#fef2f2",
    tintBorder: "#fecaca",
    chip: "#991b1b",
  },
  recovered: {
    label: "Recovered",
    title: "Source recovered",
    intro:
      "The source is refreshing normally and back inside its freshness SLO.",
    accent: "#16a34a",
    tint: "#f0fdf4",
    tintBorder: "#bbf7d0",
    chip: "#166534",
  },
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function detailRow(label: string, value: string, mono = false): string {
  const valueStyle = mono
    ? "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace;font-size:12px;font-weight:500;"
    : "";
  return `<tr>
<td valign="top" style="padding:3px 12px 3px 0;font-size:13px;line-height:1.6;color:#71717a;white-space:nowrap;">${escapeHtml(label)}</td>
<td style="padding:3px 0;font-size:13px;line-height:1.6;color:#18181b;font-weight:600;word-wrap:break-word;overflow-wrap:anywhere;${valueStyle}">${escapeHtml(value)}</td>
</tr>`;
}

/**
 * Renders the branded HTML body for one alert transition. Every interpolated
 * value is escaped: `health.source` comes from feed rows and `lastError`
 * carries upstream response text, neither of which is trusted.
 */
export function renderAlertHtml(
  health: SourceHealth,
  kind: AlertKind,
  nowMs: number,
): string {
  const theme = THEME[kind];
  const display = formatSource(health.source, health.label);
  const safeDisplay = escapeHtml(display);
  const safeLabel = escapeHtml(health.label);
  const sourceKey =
    health.label === health.source
      ? ""
      : `<div style="margin-top:2px;font-size:12px;line-height:1.4;color:#71717a;word-wrap:break-word;overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace;">${escapeHtml(health.source)}</div>`;

  const rows =
    kind === "recovered"
      ? [
          detailRow("Source", display),
          detailRow("State", STATE_LABEL[health.state]),
          detailRow(
            "Last success",
            formatTimestamp(health.lastSuccessAt, nowMs),
          ),
          detailRow(
            "Last attempt",
            formatTimestamp(health.lastAttemptAt, nowMs),
          ),
        ]
      : [
          detailRow("Source", display),
          detailRow("State", STATE_LABEL[health.state]),
          detailRow("Error kind", health.lastErrorKind ?? "unclassified"),
          detailRow("Consecutive failures", String(health.consecutiveFailures)),
          detailRow(
            "Last success",
            formatTimestamp(health.lastSuccessAt, nowMs),
          ),
          detailRow(
            "Last attempt",
            formatTimestamp(health.lastAttemptAt, nowMs),
          ),
          detailRow("Staleness SLO", formatDuration(health.maxStalenessMs)),
          detailRow("Last error", health.lastError ?? "none", true),
        ];

  const note =
    kind === "recovered"
      ? `<strong style="color:#3f3f46;">Incident closed.</strong> No action needed &mdash; the next alert fires only if the source degrades again.`
      : `<strong style="color:#3f3f46;">Check the refresh logs.</strong> This alert repeats only when the state changes; a recovery email follows once the source is healthy.`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>signal. Admin - ${escapeHtml(theme.title)}: ${safeDisplay}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${escapeHtml(theme.label)}: ${safeDisplay}. ${escapeHtml(theme.intro)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f5;">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;width:100%;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:16px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <tr><td style="height:4px;line-height:0;font-size:0;background-color:${theme.accent};">&nbsp;</td></tr>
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
            <h1 style="margin:0;font-size:24px;line-height:1.25;font-weight:700;color:#18181b;letter-spacing:-0.02em;">${escapeHtml(theme.title)}</h1>
            <p style="margin:8px 0 0;font-size:15px;line-height:1.6;color:#52525b;">${escapeHtml(theme.intro)}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="background-color:${theme.tint};border:1px solid ${theme.tintBorder};border-radius:12px;padding:20px;">
                  <div style="font-size:11px;line-height:1;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${theme.chip};">${escapeHtml(theme.label)}</div>
                  <div style="margin-top:6px;font-size:20px;line-height:1.3;font-weight:700;color:#18181b;letter-spacing:-0.01em;word-wrap:break-word;overflow-wrap:anywhere;">${safeLabel}</div>
                  ${sourceKey}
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
                    ${rows.join("\n                    ")}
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
                  ${note}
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
                  <a href="${APP_URL}/sources" style="display:inline-block;padding:12px 22px;font-size:14px;line-height:1;font-weight:600;color:#ffffff;text-decoration:none;">Open signal. Admin</a>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px 32px;">
            <div style="border-top:1px solid #e4e4e7;padding-top:18px;font-size:12px;line-height:1.6;color:#a1a1aa;">
              You're receiving this because you're an admin of signal. Admin. Sent by the source health monitor.
            </div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}
