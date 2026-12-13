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
before their first sign-in code works. If the operator list grows long, swap
the `sendOtpEmail` implementation in `functions/server/email.ts` for
Resend; nothing else changes.

With no `EMAIL_API_TOKEN`, local development logs the sign-in code to the
worker console instead of sending. Production fails closed.

### Optional analytics (System page)

The System page can show 24-hour D1, Queue, and Worker usage from the
Cloudflare GraphQL Analytics API. This is **optional**: with no token the page
reports "not configured" and still shows config, table counts, bindings, and
build metadata. Each dataset is queried independently, so one unavailable
metric (an under-scoped token, an account without queues) leaves the others
populated; every row shows its own reason when it cannot be measured.

Create an API token with **Account → Account Analytics → Read**, then store it
on the Pages project:

```bash
npx wrangler pages secret put CF_ANALYTICS_API_TOKEN --project-name boring-signal-admin
```

`CLOUDFLARE_ACCOUNT_ID` (already a plain var) supplies the account scope.
Nothing else depends on this token; an expired or under-scoped token degrades
the budget card to an error note without failing `/api/system`.

Pages injects `CF_PAGES_COMMIT_SHA`, `CF_PAGES_BRANCH`, and `CF_PAGES_URL`
automatically. Set the optional plain var `CF_PAGES_COMMIT_TIME` (an ISO
timestamp) if you want the build date shown as well.

### Domain

`admin.signal.boringcode.dev` is the canonical origin. It is attached to the
Pages project and mapped by a proxied CNAME to
`boring-signal-admin.pages.dev` in the `boringcode.dev` zone. Keep
`BETTER_AUTH_URL` in `wrangler.toml` equal to it: Better Auth builds
sign-in URLs from that value, and the Turnstile widget is scoped to it.

## Database

Migrations and the seed run from CI on every deploy. To run them by hand:

```bash
npm run db:migrate:remote
ADMIN_SEED_EMAIL=someone@example.com npm run db:seed:remote
```

The seed is idempotent (`ON CONFLICT(email) DO NOTHING`) and grants the
`admin` role with `emailVerified = 1`.

## Stalled-source alerts (cron Worker)

`workers/alerts` is a standalone scheduled Worker deployed separately from
Pages. It runs hourly, reads `sync_state` and the enabled feeds from
`DB_SIGNAL`, derives health with the same SLOs as
`functions/server/health.ts`, and emails every
`DB_ADMIN.user` row whose `role = 'admin'`. Alerts fire on entry into the
unhealthy range and on escalation from degraded to stalled; repeated hourly
observations are silent, and recovery sends a follow-up. Dedupe state
lives in `source_alert_state` (DB_ADMIN), created by
`db/migrations/0004_source_alert_state.sql`.

The same hourly run checks the free-tier budget. It reads the alert threshold
from `admin_settings` (`budget_alert_threshold_pct`, default 75%, editable on
the System page), compares it with the same Cloudflare analytics the System
page uses, and emails admins once per resource when usage reaches the
threshold. Dedupe state lives in `budget_alert_state` (DB_ADMIN), created by
`db/migrations/0006_budget_alert_state.sql`: a resource measured below the
threshold clears its row, while a resource the analytics API could not measure
keeps it.

The D1 IDs in `workers/alerts/wrangler.toml` mirror the root config. Apply new
tables with the root config (which owns the admin database) before deploying
the Worker:

```bash
npm run db:migrate:remote

# One-time: store the Email Sending and analytics tokens on the Worker.
npx wrangler secret put EMAIL_API_TOKEN --config workers/alerts/wrangler.toml
npx wrangler secret put CF_ANALYTICS_API_TOKEN --config workers/alerts/wrangler.toml

npx wrangler deploy --config workers/alerts/wrangler.toml
```

`CLOUDFLARE_ACCOUNT_ID` is a plain `[vars]` entry in the Worker config. The
email token needs the same **Account → Email Sending → Edit** permission as the
Pages project; the analytics token needs **Account → Account Analytics → Read**
(same as the Pages project's `CF_ANALYTICS_API_TOKEN`). Recipients are
read-only: add an admin with `npm run db:seed:remote` (see "Adding an admin").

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
3. Enter the address; the sign-in code arrives within a minute.
4. The code is single-use and expires in 10 minutes.

## Preview deployments and sign-in

Each PR deploys to `pr-<number>.boring-signal-admin.pages.dev`. Previews share
the production D1 and `BETTER_AUTH_URL`, so the seeded admin exists there. To
sign in on a preview:

- **With email:** add `EMAIL_API_TOKEN` (and `TURNSTILE_SECRET_KEY`) to the
  project's **Preview** environment variables in the Cloudflare dashboard, then
  redeploy the preview. The recipient must still be a verified Email Sending
  destination.
- **Without email:** a `pr-*` preview with no `EMAIL_API_TOKEN` logs the code as
  `{"event":"otp_dev_code",...}` and skips Turnstile when no secret is set. Read
  the code from that deployment's Function logs (`wrangler pages deployment
tail` or the dashboard).
- The per-email 15-minute cooldown lives in the shared D1, so a recent
  production or preview request suppresses another send for 15 minutes.
- Previews do not register the service worker, and an existing preview worker
  unregisters itself, so a stale cached shell cannot mask a new build.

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
