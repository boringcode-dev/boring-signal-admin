import type { Env } from "./env";

// Named address object, not an RFC 5322 string: Cloudflare's Email Sending
// API treats "Name <addr>" as a literal address.
const FROM = { address: "signal@signal.boringcode.dev", name: "signal. Admin" };
const REPLY_TO = "hi@boringcode.dev";

/**
 * Sends one alert through Cloudflare Email Sending's REST API. Workers cannot
 * use the `send_email` binding here because this project already relies on the
 * REST transport (see functions/server/email.ts), and one token covers both.
 */
export async function sendAlertEmail(
  env: Env,
  to: string,
  subject: string,
  text: string,
  html: string,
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
        to,
        from: FROM,
        reply_to: REPLY_TO,
        subject,
        text,
        html,
      }),
    },
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `alert email failed (${response.status}): ${detail.slice(0, 300)}`,
    );
  }
}
