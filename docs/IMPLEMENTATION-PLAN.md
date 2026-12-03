# Implementation Plan

Splits the approved [proposal](PROPOSAL.md) into reviewable PRs. Each PR is
independently shippable; later PRs stack on the foundation.

## PR 1 — Foundation and authentication (this PR)

Proposal milestones **M1** and **M2**.

- Vite + React Router 8 SPA mode, strict TypeScript, ESLint + Prettier.
- Tailwind v4, shadcn-style primitives, TanStack Query, app shell, login page.
- Hono app on `/api/*` with a session + `admin` role gate.
- Better Auth magic link on the admin D1: single-use hashed tokens, 10-minute
  expiry, `disableSignUp`, admin plugin.
- Cloudflare Email Sending transport behind `sendMagicLink`.
- Turnstile + per-email 15-minute cooldown + per-path IP rate limits.
- Idempotent `ADMIN_SEED_EMAIL` seed; Drizzle schema for the auth tables.
- CI (lint, format, typecheck, test, local migrations, build with CSP hashing
  and a bundle budget) and a Pages deploy workflow.

## PR 2 — Read-only screens (M3)

Stacked on PR 1. Owns:

- `functions/server/d1-read.ts` — SELECT repository over boring-signal's D1.
- `functions/server/routes/reads.ts` — `/dashboard`, `/sources`, `/items`,
  `/digests`, `/saved`.
- `app/routes/{sources,items,digests,saved}.tsx` and their nav entries.

Reads `items`, `sync_state`, `feeds`, `feed_icons`, `digests`,
`saved_articles`. Charts through shadcn/Recharts, tables through TanStack
Table. No writes.

## PR 3 — Feed management and refresh (M4)

Stacked on PR 1. Owns:

- `functions/server/d1-feeds.ts` — the pinned feed-mutation contract:
  20-feed cap at the write path, dedupe by URL, lock-guarded removal
  (`feed:<id>`), and one `DB.batch` per mutation.
- `functions/server/queue.ts` — producer-only `REFRESH_QUEUE` publisher
  emitting `{ version: 1, source, runId, weekly: false }`.
- `functions/server/routes/feeds.ts` — list/add/remove/toggle/OPML/refresh.
- `app/routes/feeds.tsx` and the refresh controls on the dashboard.
- Contract tests mirroring boring-signal's `feedsAdmin.spec.ts` and
  `refreshQueue.spec.ts`.

## Later (M5)

Preview deploys per PR, a Playwright login E2E, Lighthouse smoke against the
preview URL, and the boring-signal-side removal of its public feed endpoints
once PR 3 lands.
