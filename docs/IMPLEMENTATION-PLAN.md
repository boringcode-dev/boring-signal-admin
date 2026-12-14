# Implementation Plan

Status as of 2026-12-04. The foundation, every roadmap feature, and M5
hardening are merged to `main`.

## Shipped

### Foundation and authentication (M1–M2)

- Vite + React Router 8 SPA mode, strict TypeScript, ESLint + Prettier.
- Tailwind v4, shadcn-style primitives, TanStack Query, app shell, login page.
- Hono `/api/*` with a session + `admin` role gate.
- Better Auth one-time code on the admin D1: single-use codes hashed at rest,
  10-minute expiry, `disableSignUp`, admin plugin.
- Cloudflare Email Sending transport behind `sendOtpEmail`.
- Turnstile + per-email 15-minute cooldown + per-path IP rate limits.
- Idempotent `ADMIN_SEED_EMAIL` seed; Drizzle schema for the auth tables.
- CI (lint, format, typecheck, test, local migrations, build with CSP hashing
  and a bundle budget) and a Worker deploy workflow.

### Read-only screens (M3)

- `functions/server/d1-read.ts` — SELECT repository over boring-signal's D1.
- `functions/server/routes/reads.ts` — `/dashboard`, `/sources`, `/items`,
  `/digests`, `/saved`.
- `app/routes/{sources,items,digests,saved}.tsx` and nav entries.

### Feed management and refresh (M4)

- `functions/server/d1-feeds.ts` — 20-feed cap at the write path, dedupe by
  URL, lock-guarded removal (`feed:<id>`), one `DB.batch` per mutation.
- `functions/server/queue.ts` — producer-only `REFRESH_QUEUE` publisher.
- `functions/server/routes/feeds.ts` — list/add/remove/toggle/OPML/refresh.
- Custom feed display order: `feeds.sort_order` (a column owned by
  boring-signal's D1 migration), up/down controls on the Feeds screen, and a
  `feed.reorder` audit entry.
- Contract tests mirroring boring-signal's `feedsAdmin.spec.ts` and
  `refreshQueue.spec.ts`.

### Roadmap features (issues #6–#15)

| Issue | Feature                                 | PR  |
| ----- | --------------------------------------- | --- |
| #6    | Refresh receipts and run history        | #17 |
| #7    | Audit log for admin mutations           | #16 |
| #8    | Items detail drawer and URL filters     | #18 |
| #9    | Trend charts from existing D1 data      | #20 |
| #10   | Stalled-source alerting Worker          | #19 |
| #11   | Admin and session management            | #24 |
| #12   | Feed editing, bulk actions, URL preview | #25 |
| #13   | Export and backup                       | #21 |
| #14   | System and free-tier budget page        | #23 |
| #15   | Saved-article purge and retention       | #22 |

Migrations `0002`–`0005` are applied remotely. The `boring-signal-alerts`
Worker is deployed separately from the admin Worker.

### M5 hardening

- **Preview deploys per PR** — `.github/workflows/preview-cloudflare.yml`
  uploads a Worker version with a `pr-<number>` preview alias on every PR and
  upserts a single preview comment (PR #27).
- **Playwright login E2E** — `.github/workflows/e2e.yml` drives the real
  sign-in flow against a local `npm run preview` server (PR #29).
- **Lighthouse smoke** — `.github/workflows/lighthouse.yml` audits the built SPA
  with `@lhci/cli` (PR #28).
- **boring-signal's public feed endpoints** — removed in that repository.

## Pending

Nothing is outstanding in this repository.

### Deferred (proposal)

- CF Access as a second gate.
- Runtime config editing (`SIGNAL_*` vars) — env-bound; editing requires a
  Cloudflare API token with write scope, so it stays out of scope.
- Extract the shared feed-mutation and queue contract into a package if the
  duplicated contract ever drifts.
