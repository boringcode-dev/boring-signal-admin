/**
 * Per-email sign-in-code cooldown. One send per address per 15 minutes bounds
 * abuse even if Turnstile is bypassed. It lives in the admin D1 (a tiny
 * table) so the app needs no extra binding or permission beyond its own
 * database.
 */
const COOLDOWN_MS = 15 * 60 * 1000;

async function emailHash(email: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(email.trim().toLowerCase()),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** True when a code was sent recently and another send must be suppressed. */
export async function isCoolingDown(
  db: D1Database,
  email: string,
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT sent_at FROM magic_link_cooldown WHERE email_hash = ?`)
    .bind(await emailHash(email))
    .first<{ sent_at: number }>();
  return row !== null && Date.now() - row.sent_at < COOLDOWN_MS;
}

export async function startCooldown(
  db: D1Database,
  email: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO magic_link_cooldown (email_hash, sent_at) VALUES (?, ?)
       ON CONFLICT(email_hash) DO UPDATE SET sent_at = excluded.sent_at`,
    )
    .bind(await emailHash(email), Date.now())
    .run();
}
