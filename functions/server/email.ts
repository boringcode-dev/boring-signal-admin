import type { Bindings } from "./env";

const FROM = "signal@signal.boringcode.dev";
const REPLY_TO = "hi@boringcode.dev";

/**
 * Sends the magic link through Cloudflare Email Sending. Swapping providers
 * (e.g. Resend) means changing this function only: auth logic does not see
 * the transport.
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

  await env.EMAIL.send({
    to,
    from: FROM,
    replyTo: REPLY_TO,
    subject: "Your Boring Signal Admin sign-in link",
    text,
    headers: {
      // Magic links must never be forwarded or leaked through a referrer.
      "X-Auto-Response-Suppress": "All",
    },
  });
}
