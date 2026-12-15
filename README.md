# signal. Admin

Web-based admin for [signal.](https://github.com/boringcode-dev/boring-signal) — a Cloudflare-native feed reader for engineering and research signals.

## Status

**Foundation and authentication are implemented** (proposal milestones M1–M2). Feed management and the read-only screens land in the follow-up PRs described in [`docs/IMPLEMENTATION-PLAN.md`](docs/IMPLEMENTATION-PLAN.md).

## Stack

- **Platform**: Cloudflare Workers + Workers Static Assets (Cloudflare CLI `cf`) + D1 (two databases)
- **Frontend**: React 19 + React Router 8 (SPA mode) + Vite + TypeScript
- **API**: Hono
- **Auth**: Better Auth one-time code, no registration, seeded admin
- **Email**: Cloudflare Email Sending
- **UI**: Tailwind CSS v4 + shadcn-style source components + TanStack Query

See [`docs/PROPOSAL.md`](docs/PROPOSAL.md) for the approved architecture and
[`docs/RUNBOOK.md`](docs/RUNBOOK.md) for first-time Cloudflare setup, secrets,
and adding an admin.

## Local development

```bash
npm install
cp .env.example .dev.vars   # then fill BETTER_AUTH_SECRET etc.
npm run db:migrate:local
npm run db:seed:local
npm run build
npm run preview             # local Worker preview (SPA + API) on http://localhost:8788
```

`npm run dev` runs the Vite dev server for fast UI iteration. It serves the SPA
only; API calls need `npm run preview` (or `npm run build && npm run preview`),
which serves the built SPA and API Worker locally in the Workers runtime with
local D1 bindings. Secrets come from `.dev.vars`; `npm run preview` runs the
Worker dev server in development mode so local auth uses `http://localhost:8788`
and Turnstile is skipped when no secret is set. Production always verifies
Turnstile and fails closed.

In development the sign-in code is logged to the server output instead of being
emailed — look for `"event":"otp_dev_code"` — so the flow can be completed
without a mail client.

## Install as an app

The admin ships a web app manifest and a minimal service worker, so it installs
as a standalone app with the same icon as signal. Sign-in uses a one-time code
rather than an emailed link because a link would open in the browser, and on iOS
a home-screen app has storage isolated from Safari. Entering the code inside the
installed app works on every platform.

## Scripts

| Script                                 | Purpose                                       |
| -------------------------------------- | --------------------------------------------- |
| `npm run dev`                          | Vite dev server (SPA only)                    |
| `npm run build`                        | SPA build + CSP hashing + Worker Build Output |
| `npm run preview`                      | Serve the built SPA and API Worker locally    |
| `npm run deploy`                       | Deploy the Worker from prebuilt output (`cf`) |
| `npm run deploy:alerts`                | Build and deploy the alerts cron Worker       |
| `npm run typecheck`                    | Route typegen + `tsc` for app and workers     |
| `npm test`                             | Vitest                                        |
| `npm run lint` / `npm run format`      | ESLint / Prettier                             |
| `npm run db:migrate:local` / `:remote` | Apply admin D1 migrations                     |
| `npm run db:seed:local` / `:remote`    | Idempotent admin seed                         |

## Bundle budget

Measured initial payload after the foundation build: **143.6 KB gzip**
(React 19 + React Router 8 runtime + TanStack Query; login and dashboard code
is split out). `scripts/postbuild.mjs` fails the build above 160 KB. The
proposal's original 60 KB target assumed a leaner runtime than this stack
ships; the budget is intentionally tracked as a hard ceiling and revisited if
route chunks grow.

## Security notes

- Session cookies are httpOnly, `SameSite=Lax`, and `Secure` over HTTPS.
- Sign-in codes are single-use, hashed at rest, and expire in 10 minutes.
- Login responses are identical for known and unknown addresses.
- Turnstile, a per-email 15-minute cooldown, and Better Auth's per-path IP
  limits bound abuse.
- `/api/*` except `/api/auth/*` requires an `admin` role; the SPA guard is a
  convenience, the API is the boundary.
- The CSP is strict (`script-src 'self'` plus build-time SHA-256 hashes for the
  SPA bootstrap script); Turnstile's origins are the only third-party entries.

## License

MIT © 2026 boringcode-dev
