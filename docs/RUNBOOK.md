# Runbook

One-time setup and routine operations. Everything here is on the Cloudflare
free tier.

## One-time Cloudflare setup

Run these with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exported
(the workspace `.envrc` provides them via direnv).

```bash
npx wrangler pages project create boring-signal-admin --production-branch main
```

Generate and store the auth secret. Rotating it invalidates every session.

```bash
openssl rand -base64 32 | npx wrangler pages secret put BETTER_AUTH_SECRET --project-name boring-signal-admin
```

### Turnstile

Create a Turnstile widget for `admin.signal.boringcode.dev` (plus
`localhost` for development) in the Cloudflare dashboard.

- The **site key** is public: set the GitHub Actions repository variable
  `TURNSTILE_SITE_KEY`. The deploy workflow bakes it in as
  `VITE_TURNSTILE_SITE_KEY`.
- The **secret key** goes to the Pages project:

```bash
npx wrangler pages secret put TURNSTILE_SECRET_KEY --project-name boring-signal-admin
```

Until the secret is set, production login fails closed: the login form
returns its generic success but sends nothing.

### Email Sending

Pages Functions do not support the `send_email` binding, so the app sends
through the Email Sending REST API. Create an API token with **Account →
Email Sending → Edit**, then store it on the project:

```bash
npx wrangler pages secret put EMAIL_API_TOKEN --project-name boring-signal-admin
```

Enable Email Sending for the `signal.boringcode.dev` zone and confirm the
sender address. On the free plan **only verified destination addresses can
receive mail**, so every admin's address must be verified in the dashboard
before their first magic link works. If the operator list grows long, swap
the `sendMagicLinkEmail` implementation in `functions/server/email.ts` for
Resend; nothing else changes.

With no `EMAIL_API_TOKEN`, local development logs the magic link to the
worker console instead of sending. Production fails closed.

### Domain

`admin.signal.boringcode.dev` is attached to the Pages project, but it needs a
proxied CNAME to `boring-signal-admin.pages.dev` in the `boringcode.dev` zone
before it verifies. Until then, `BETTER_AUTH_URL` in `wrangler.toml` points at
`https://boring-signal-admin.pages.dev` so magic links resolve. Switch it back
to the custom domain (and redeploy) once the CNAME is in place. Keep the value
equal to the origin users actually visit: Better Auth builds link URLs from it.

## Database

Migrations and the seed run from CI on every deploy. To run them by hand:

```bash
npm run db:migrate:remote
ADMIN_SEED_EMAIL=someone@example.com npm run db:seed:remote
```

The seed is idempotent (`ON CONFLICT(email) DO NOTHING`) and grants the
`admin` role with `emailVerified = 1`.

## GitHub Actions

Repository secrets:

- `CLOUDFLARE_API_TOKEN` — scoped to Pages (edit), the two D1 databases, and
  the queue.
- `CLOUDFLARE_ACCOUNT_ID`

Repository variables:

- `ADMIN_SEED_EMAIL` — the seeded admin (default `phatpham9@gmail.com`).
- `TURNSTILE_SITE_KEY` — the public Turnstile site key.

## First login

1. Verify the admin's email address in the Cloudflare Email Sending settings.
2. Open `https://admin.signal.boringcode.dev/login`.
3. Enter the address; the magic link arrives within a minute.
4. The link is single-use and expires in 10 minutes.

## Adding an admin

1. Verify the new address with Email Sending.
2. Seed it:

```bash
ADMIN_SEED_EMAIL=new-admin@example.com npm run db:seed:remote
```

3. They sign in the same way. There is no registration path.

## Operational notes

- **Magic-link abuse**: Turnstile, a 15-minute per-email cooldown, and
  Better Auth's per-path IP limits (5/min on sign-in, 10/min on verify) all
  apply. Login responses are identical for known and unknown addresses.
- **Sessions**: 7-day rolling expiry. Revoking is server-side; rotating
  `BETTER_AUTH_SECRET` invalidates all sessions at once.
- **Refreshes**: the admin only enqueues messages on boring-signal's
  `REFRESH_QUEUE`. Its worker does the fetching, locking, retries, and
  dead-lettering.
- **Feed writes**: the admin is the only writer. The 20-feed cap, dedupe, and
  lock-guarded delete live in `functions/server/d1-feeds.ts` and are pinned by
  tests.
