import type { Bindings } from "./env";

const FROM = "signal@signal.boringcode.dev";
const REPLY_TO = "hi@boringcode.dev";

/**
 * Sends the one-time sign-in code through Cloudflare Email Sending's REST API.
 * Pages Functions cannot bind `send_email`, so the transport uses an API token
 * with Email Sending permission. Swapping providers (e.g. Resend) means
 * changing this function only: auth logic does not see the transport.
 *
 * Cloudflare's free plan only delivers to verified destination addresses, so
 * a new admin must be verified in the dashboard before their first login.
 */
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
        subject: "Your signal. Admin sign-in code",
        text,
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
