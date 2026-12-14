# Runbook

One-time setup and routine operations. Everything here is on the Cloudflare
free tier.

## One-time Cloudflare setup

Run these with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exported
(the workspace `.envrc` provides them via direnv). Use `npx cf auth login` if
you prefer interactive authentication.

The admin is a Worker with static assets, configured in `cloudflare.config.ts`
and deployed with the Cloudflare CLI (`cf`). The `boring-signal-admin` Worker
is created by the first deploy; there is no separate project-create step. The
two D1 database IDs are already declared in `cloudflare.config.ts`. For a new
Cloudflare account, create the databases and paste the returned IDs into the
config:

```bash
npx cf d1 create --name boring-signal-admin
npx cf d1 create --name boring-signal
```

### First deploy and secrets

The Worker's required secrets are declared with `bindings.secret()` in
`cloudflare.config.ts`. Cloudflare refuses to create a brand-new Worker while
required secrets are unset, so seed them on the first deploy with a temporary
secrets file (for example `/tmp/bsa-secrets.env`, never committed):

```bash
npm run build
npx cf deploy --prebuilt --secrets-file /tmp/bsa-secrets.env
```

The file is dotenv or JSON format and contains the three required secrets:

```dotenv
BETTER_AUTH_SECRET=...
EMAIL_API_TOKEN=...
TURNSTILE_SECRET_KEY=...
```

Generate the auth secret with `openssl rand -base64 32`. Rotating it
invalidates every session.

Once the Worker exists, update or rotate secrets individually:

```bash
npx cf workers secrets update BETTER_AUTH_SECRET --worker boring-signal-admin
```

The deploy workflow on `main` runs `npm run deploy` (`cf deploy --prebuilt`),
which inherits the Worker's existing secrets.

### Turnstile

Create a Turnstile widget for `admin.signal.boringcode.dev` (plus
`localhost` for development) in the Cloudflare dashboard.

- The **site key** is public: set the GitHub Actions repository variable
  `TURNSTILE_SITE_KEY`. The deploy workflow bakes it in as
  `VITE_TURNSTILE_SITE_KEY`.
- The **secret key** goes to the Worker:

```bash
npx cf workers secrets update TURNSTILE_SECRET_KEY --worker boring-signal-admin
```

Until the secret is set, production login fails closed: the login form
returns its generic success but sends nothing.

### Email Sending

The app sends through the Email Sending REST API with a scoped API token
rather than a `send_email` binding. Create an API token with **Account →
Email Sending → Edit**, then store it on the Worker:

```bash
npx cf workers secrets update EMAIL_API_TOKEN --worker boring-signal-admin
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
on the Worker:

```bash
npx cf workers secrets update CF_ANALYTICS_API_TOKEN --worker boring-signal-admin
```

`CF_ANALYTICS_API_TOKEN` is intentionally not declared as a required secret in
`cloudflare.config.ts`, so it is never needed for a deploy; `cf deploy` keeps
existing secrets across versions. `CLOUDFLARE_ACCOUNT_ID` (already a plain var)
supplies the account scope. Nothing else depends on this token; an expired or
under-scoped token degrades the budget card to an error note without failing
`/api/system`.

### Build metadata

The build workflows pass `APP_COMMIT_SHA`, `APP_BRANCH`, `APP_URL`, and
`APP_BUILD_TIME` to `npm run build`; `cloudflare.config.ts` bakes them into the
Worker as text vars. A branch starting with `pr-` marks a Worker version
preview for the dev sign-in fallback. Local builds leave the values empty and
the System page shows "not reported".

### Domain

`admin.signal.boringcode.dev` is the canonical origin. Attach it as a custom
domain to the `boring-signal-admin` Worker (Cloudflare dashboard → Workers &
Pages → `boring-signal-admin` → Settings → Domains & Routes) and remove any old
Pages CNAME pointing at `boring-signal-admin.pages.dev` when cutting over. Keep
`BETTER_AUTH_URL` in `cloudflare.config.ts` equal to it: Better Auth builds
sign-in URLs from that value, and the Turnstile widget is scoped to it.

## Database

Migrations and the seed run from CI on every deploy. To run them by hand:

```bash
npm run db:migrate:remote
ADMIN_SEED_EMAIL=someone@example.com npm run db:seed:remote
```

The seed is idempotent (`ON CONFLICT(email) DO NOTHING`) and grants the
`admin` role with `emailVerified = 1`. Local state lives in `.cloudflare/state`.

## Stalled-source alerts (cron Worker)

`workers/alerts` is a standalone scheduled Worker deployed separately from the
admin Worker. It runs hourly, reads `sync_state` and the enabled feeds from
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

The D1 IDs in `workers/alerts/cloudflare.config.ts` mirror the root config.
Apply new tables with the root config (which owns the admin database) before
deploying the Worker:

```bash
npm run db:migrate:remote

# One-time: store the Email Sending and analytics tokens on the Worker.
npx cf workers secrets update EMAIL_API_TOKEN --worker boring-signal-alerts
npx cf workers secrets update CF_ANALYTICS_API_TOKEN --worker boring-signal-alerts

npm run deploy:alerts
```

`npm run deploy:alerts` builds `workers/alerts` with the Cloudflare Vite
plugin and runs `cf deploy --prebuilt` from that directory. If the Worker does
not exist yet, its first deploy also needs `--secrets-file` (see "First deploy
and secrets").

`CLOUDFLARE_ACCOUNT_ID` is a plain `bindings.text` entry in the Worker config.
The email token needs the same **Account → Email Sending → Edit** permission as
the admin Worker; the analytics token needs **Account → Account Analytics →
Read** (same as the admin Worker's `CF_ANALYTICS_API_TOKEN`). Recipients are
read-only: add an admin with `npm run db:seed:remote` (see "Adding an admin").

## GitHub Actions

Repository secrets:

- `CLOUDFLARE_API_TOKEN` — scoped to Workers (edit), the two D1 databases, and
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

Each PR uploads a Worker version with a `pr-<number>` preview alias and the
workflow comments its `*.workers.dev` URL on the PR. Previews share the
production D1, secrets, and `BETTER_AUTH_URL`, so the seeded admin exists there.
To sign in on a preview:

- **With email:** when the Worker has `EMAIL_API_TOKEN` (and
  `TURNSTILE_SECRET_KEY`), sign-in emails normally; the recipient must still be
  a verified Email Sending destination.
- **Without email:** if the Worker has no `EMAIL_API_TOKEN`, a `pr-*` preview
  logs the code as `{"event":"otp_dev_code",...}` and skips Turnstile when no
  secret is set. Stream the Worker logs with
  `npx cf observability tail --worker boring-signal-admin` (or the dashboard).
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
