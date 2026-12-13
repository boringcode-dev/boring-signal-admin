import type { Bindings } from "./env";

// Cloudflare's Email Sending API takes a named address as { address, name };
// the RFC 5322 "Name <addr>" string form is treated as a literal address.
const FROM = { address: "signal@signal.boringcode.dev", name: "signal. Admin" };
const REPLY_TO = "hi@boringcode.dev";
const APP_URL = "https://admin.signal.boringcode.dev";
const BRAND_ORANGE = "#f97316";
const SUBJECT = "signal. Admin - Your sign-in code";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Branded HTML body for the sign-in code. Inline styles and table layout keep
 * it intact across email clients, which strip <style> and drop flexbox/grid.
 * The plain-text part remains the source of truth for accessibility.
 */
export function renderOtpHtml(to: string, otp: string): string {
  const safeTo = escapeHtml(to);
  const safeOtp = escapeHtml(otp);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${SUBJECT}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">Your sign-in code is ${safeOtp}. It expires in 10 minutes and works once.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f5;">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;width:100%;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:16px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <tr><td style="height:4px;line-height:0;font-size:0;background-color:${BRAND_ORANGE};">&nbsp;</td></tr>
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
            <h1 style="margin:0;font-size:24px;line-height:1.25;font-weight:700;color:#18181b;letter-spacing:-0.02em;">Your sign-in code</h1>
            <p style="margin:8px 0 0;font-size:15px;line-height:1.6;color:#52525b;">Enter this code in signal. Admin to finish signing in.</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td align="center" style="background-color:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:24px 12px;">
                  <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace;font-size:40px;line-height:1;font-weight:700;letter-spacing:0.26em;text-indent:0.26em;color:#18181b;">${safeOtp}</div>
                </td>
              </tr>
            </table>
            <p style="margin:14px 0 0;font-size:13px;line-height:1.5;color:#71717a;text-align:center;">Expires in 10 minutes &middot; single use</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 32px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="background-color:#fafafa;border:1px solid #f4f4f5;border-radius:10px;padding:14px 16px;font-size:13px;line-height:1.6;color:#52525b;">
                  <strong style="color:#3f3f46;">Didn't request this?</strong> You can safely ignore this email &mdash; your account stays the same. Don't share this code with anyone.
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px 32px;">
            <div style="border-top:1px solid #e4e4e7;padding-top:18px;font-size:12px;line-height:1.6;color:#a1a1aa;">
              Sent to ${safeTo}. signal. Admin never asks for your sign-in code by email, chat, or phone.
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

export interface TransactionalEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Sends one message through Cloudflare Email Sending's REST API. Pages
 * Functions cannot bind `send_email`, so the transport uses an API token with
 * Email Sending permission. Swapping providers (e.g. Resend) means changing
 * this function only: callers do not see the transport.
 *
 * Cloudflare's free plan only delivers to verified destination addresses, so
 * a new admin must be verified in the dashboard before their first login.
 */
export async function sendTransactionalEmail(
  env: Bindings,
  email: TransactionalEmail,
): Promise<void> {
  if (!env.EMAIL_API_TOKEN) {
    throw new Error("EMAIL_API_TOKEN is not configured");
  }

  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/email/sending/send`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.EMAIL_API_TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        to: email.to,
        from: FROM,
        reply_to: REPLY_TO,
        subject: email.subject,
        text: email.text,
        html: email.html,
      }),
    },
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `email send failed (${response.status}): ${detail.slice(0, 300)}`,
    );
  }
}

/** Sends the one-time sign-in code; auth logic does not see the transport. */
export async function sendOtpEmail(
  env: Bindings,
  to: string,
  otp: string,
): Promise<void> {
  const text = [
    "Sign in to signal. Admin",
    "",
    `Your sign-in code is ${otp}.`,
    "",
    "Enter it in the app to finish signing in. The code expires in 10",
    "minutes and works once.",
    "If you did not request it, ignore this email — nothing changes.",
  ].join("\n");

  if (!env.EMAIL_API_TOKEN) {
    // Local development and PR previews have no email credentials; the
    // captured code stands in for the inbox. Production always requires the
    // token.
    const isPreview = (env.CF_PAGES_BRANCH ?? "").startsWith("pr-");
    if (env.ENVIRONMENT === "development" || isPreview) {
      console.info(JSON.stringify({ event: "otp_dev_code", email: to, otp }));
      return;
    }
    throw new Error("EMAIL_API_TOKEN is not configured");
  }

  await sendTransactionalEmail(env, {
    to,
    subject: SUBJECT,
    text,
    html: renderOtpHtml(to, otp),
  });
}
