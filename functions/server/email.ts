import type { Bindings } from "./env";

const FROM = "signal@signal.boringcode.dev";
const REPLY_TO = "hi@boringcode.dev";

/**
 * Sends the magic link through Cloudflare Email Sending's REST API. Pages
 * Functions cannot bind `send_email`, so the transport uses an API token with
 * Email Sending permission. Swapping providers (e.g. Resend) means changing
 * this function only: auth logic does not see the transport.
 *
 * Cloudflare's free plan only delivers to verified destination addresses, so
 * a new admin must be verified in the dashboard before their first login.
 */
export async function sendMagicLinkEmail(
  env: Bindings,
  to: string,
  url: string,
): Promise<void> {
  const text = [
    "Sign in to Boring Signal Admin",
    "",
    "Open this single-use link to finish signing in:",
    url,
    "",
    "The link expires in 10 minutes and works once.",
    "If you did not request it, ignore this email — nothing changes.",
  ].join("\n");

  if (!env.EMAIL_API_TOKEN) {
    // Local development has no email credentials; the captured URL stands in
    // for the inbox. Production always requires the token.
    if (env.ENVIRONMENT === "development") {
      console.info(
        JSON.stringify({ event: "magic_link_dev_link", email: to, url }),
      );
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
        subject: "Your Boring Signal Admin sign-in link",
        text,
        headers: { "Reply-To": REPLY_TO },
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
