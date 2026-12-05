# Boring Signal Admin — Architecture & Stack Proposal

Status: **approved** — merged 2026-12-03
Date: 2026-12-03
Author: Claude (Opus 4.6), for review by @phatpham9

## 1. Purpose

A web-based admin app for [boring-signal](https://github.com/boringcode-dev/boring-signal) ("signal." — a Cloudflare-native feed reader). It must let the operator manage feeds and sources, watch refresh health, browse items, inspect digests, and trigger refreshes — behind passwordless magic-link auth with no registration.

Hard requirements:

| # | Requirement | Constraint |
|---|-------------|------------|
| R1 | Same infrastructure | Cloudflare free tier only |
| R2 | Stack | Same as boring-signal where it wins; most-popular alternative where it doesn't |
| R3 | Auth | Passwordless magic link via email, **no registration** |
| R4 | Seed | `phatpham9@gmail.com` seeded with admin access |
| R5 | Performance | Tiny bundle, lightning fast |

## 2. TL;DR

| Area | boring-signal (today) | Admin proposal | Why |
|------|----------------------|----------------|-----|
| Platform | Cloudflare Worker + D1 | **Cloudflare Pages** (SPA assets) + **Pages Functions** (API) + **D1** | Pages is free-tier unlimited for static; SPA needs no Worker CPU per page load |
| Frontend | Vanilla TS SSR + hand-rolled JS | **React 19 + React Router v7 (SPA mode) + Vite** | React Router: 77M weekly npm downloads, 56.7k stars; SPA mode = smallest bundle + zero SSR cost behind auth |
| API layer | Hand-rolled router in Worker | **Hono** (Pages Functions) | Most popular Workers framework (110M weekly downloads); typed RPC end-to-end |
| Auth | None (read-only UI, secret-gated refresh) | **Better Auth** (magic-link plugin, no signup) | Most popular self-hosted TS auth (19M weekly downloads, 31k stars); native D1 support |
| Email | — | **Cloudflare Email Sending** | Same infra (R1), free tier, no third-party dependency; verified-recipient rule fits the no-registration model |
| Data access | D1, raw SQL, repository pattern | **Raw D1, direct** — reads everywhere, writes scoped to feed management; **REFRESH_QUEUE producer** to trigger refreshes | The admin makes **no HTTP calls to boring-signal**; its public feed APIs are slated for removal, and the admin becomes the only writer |
| DB tooling | Raw SQL | **Drizzle ORM** for the admin's own DB | Most-downloaded TS ORM (46.8M weekly vs Prisma 24.1M) |
| UI | Custom CSS | **Tailwind CSS v4 + shadcn/ui** | Tailwind 175M weekly; shadcn 129.8k stars; source-copied components = tree-shaken |
| Data fetching / tables / forms | Hand-rolled | **TanStack Query / Table, React Hook Form + Zod** | De-facto standards (86M / 35.7M / 61.6M / 434M weekly) |
| Charts | — | **Recharts** via shadcn charts | Most popular React chart lib (64.6M weekly) |
| CI/CD | GitHub Actions + wrangler | Same pattern | Consistency; Pages GitHub integration for preview deploys |

All popularity figures are npm weekly downloads / GitHub stars measured 2026-12-03. Download counts are inflated by agentic tooling but directionally valid.

## 3. What boring-signal looks like today

Key facts that shape this design (from reading the repo):

- **Zero-framework by design.** `core/` is platform-agnostic domain logic (ports & adapters); `platforms/cloudflare/` is the Worker entry, D1 repository, and migrations; `web-static/` is hand-rolled vanilla JS + inline CSS. Only two runtime deps (`fast-xml-parser`, `node-html-parser`). This philosophy is right for a public feed reader whose UI is a scrollable card grid — but an admin console is forms, tables, dialogs, and charts, where hand-rolling DOM costs more than it buys.
- **D1 is the system of record.** Tables: `items`, `sync_state`, `feeds`, `feed_icons`, `saved_articles`, `digests`, `item_stats`, `refresh_locks`, embeddings/clusters, `items_fts` (18 migrations).
- **The public app currently exposes unauthenticated feed-management endpoints** (`POST /api/feeds`, `DELETE /api/feeds/:id`, `POST /api/feeds/opml`, `POST /api/refresh`). These are **slated for removal** — feed management moves to this admin as the only writer. Consequently the admin does not call boring-signal's HTTP API at all: it connects **directly to boring-signal's D1** and to its `REFRESH_QUEUE` (as a producer), which keeps boring-signal's locks, fan-out, retry, and dead-letter machinery authoritative without exposing write endpoints to the public.
- **No accounts exist.** Client state is anonymous (`localStorage` + optional sync key). The admin app introduces the *first* user concept, so it owns the auth database.
- **Cloudflare bindings in play**: D1, Queues (10k ops/day free), Workflows, Workers AI (10k neurons/day), Browser Run (10 min/day), Rate Limiting bindings, Cron. The free-tier budget is already deliberately managed (see wrangler.toml comments).
- **CI**: `ci.yml` (typecheck + vitest), `deploy-cloudflare.yml` (secrets validation → tests → D1 migrations → deploy), plus preview-branch workflows. The admin repo should mirror this shape.
- The zone `signal.boringcode.dev` is on Cloudflare, so a subdomain for the admin costs nothing and inherits the zone.

## 4. Deployment architecture

```mermaid
flowchart LR
    subgraph Browser
        U[Admin operator<br/>admin.signal.boringcode.dev]
    end

    subgraph "Cloudflare free tier (boringcode-dev account)"
        P[Pages project<br/>boring-signal-admin]
        P --> S[Static SPA assets<br/>Vite build, CDN-cached]
        P --> F[Pages Functions<br/>Hono + Better Auth]
        F -->|auth data| D1A[(D1: boring-signal-admin<br/>user / session / account / verification)]
        F -->|reads + feed-management writes| D1B[(D1: boring-signal<br/>items, feeds, sync_state, refresh_locks…)]
        F -->|publish refresh messages| Q[REFRESH_QUEUE]
        F -->|magic link email| E[Cloudflare Email Sending]
        Q -->|consumed by| W[boring-signal Worker]
    end

    U --> P
```

- **One Pages project** hosts both the SPA (static assets, unlimited free requests/bandwidth) and the API (Pages Functions, counted against the Workers free tier: 100k requests/day, 10 ms CPU). Admin traffic is tiny: well under 1k requests/day.
- **Two D1 databases.** `boring-signal-admin` (new) holds auth tables and is owned by this repo. `boring-signal` (existing, `database_id 085fdcd6-5e07-475c-979f-b89c7add0bc1`) is bound **directly** — the same account can bind any D1 database to any Workers/Pages project. Reads cover the whole schema; **writes are deliberately scoped** to the feed-management surface (§7) and follow boring-signal's invariants (per-source refresh lock before delete, one `DB.batch` per logical mutation, 20-feed cap).
- **No HTTP calls to boring-signal.** Refreshes are triggered by publishing to boring-signal's `REFRESH_QUEUE` as a producer binding — the exact messages its cron publishes (`{ version: 1, source, runId, weekly }`, validated against configured sources in [`refreshQueue.ts`](https://github.com/boringcode-dev/boring-signal/blob/main/platforms/cloudflare/src/refreshQueue.ts)). boring-signal's consumer then does the fetch/parse/retry/dead-letter work with its own CPU budget and locks. The admin never needs `REFRESH_SECRET` — that stays boring-signal's internal concern.
- **Email**: Cloudflare Email Sending (free, same infra) — §5.4.
- **Domain**: `admin.signal.boringcode.dev` (approved; the zone already exists). Preview deploys get `*.pages.dev` URLs per PR, mirroring boring-signal's preview workflow.

### Free-tier budget for the admin

| Resource | Free limit | Projected admin usage | Headroom |
|---|---|---|---|
| Pages static requests / bandwidth | Unlimited | All page loads | ✅ |
| Pages Functions / Workers requests | 100,000 / day | < 1,000 / day | ✅ |
| D1 rows read | 5M / day | < 1k / day | ✅ |
| D1 rows written | 100k / day | Sessions, seeds, feed edits: < 100 / day | ✅ |
| D1 storage | 5 GB total | Auth tables: KBs | ✅ |
| Pages builds | 500 / month | CI + previews: < 100 | ✅ |
| Email Sending | Free (beta) — recipients must be verified destination addresses | Magic links to seeded admins: < 10 / day | ✅ |
| Queue operations | 10k / day | One message per source per manual refresh: < 100 / day | ✅ |
| Turnstile | Free, unlimited | Login form | ✅ |
| Custom domains | 100 / Pages project | 1 | ✅ |

No paid products anywhere in the happy path. (Limits verified against [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Pages limits](https://developers.cloudflare.com/pages/platform/limits/), and [Email Sending](https://developers.cloudflare.com/email-routing/sending-email/) docs on 2026-12-03.)

## 5. Stack selection, per area

### 5.1 Frontend framework — React Router v7 (SPA mode)

Candidates:

| Framework | npm weekly | Stars | Bundle profile | Cloudflare story | Verdict |
|---|---|---|---|---|---|
| **Next.js** | 83.2M | 143.9k | Heaviest: RSC runtime + framework overhead (~90KB+ gzip baseline) | OpenNext shim, not first-class | Most popular overall, wrong fit for R1/R5 |
| **React Router v7 (SPA)** | 77.5M | 56.7k | ~45–60KB gzip initial with React 19 | Static deploy — no adapter needed | **Chosen** |
| SvelteKit | 4.5M | 20.9k | Smallest output (~20KB) | `adapter-cloudflare` first-class | Great perf, weaker admin ecosystem (shadcn/TanStack are React) |
| TanStack Start | 15.3M | 15.4k | Similar to RR7 | Works on CF | Younger; RR7 more battle-tested |
| SolidStart | 0.3M | 5.9k | Very small | `adapter-cloudflare` | Not popular enough for R2 |
| Astro | 12.3M | 64.4k | Small for content sites | First-class | Islands model fights a CRUD admin; not the tool |

Rationale for **React Router v7 framework mode with `ssr: false`**:

- **Tiny bundle**: no RSC payloads, no server runtime shipped to the client, route-level code splitting with lazy routes, `Link` prefetch on hover. The initial chunk is the login/shell; dashboards load their own chunks.
- **Lightning fast**: HTML is a ~1KB static shell served from Cloudflare's CDN (Brotli, HTTP/3, sub-30ms TTFB anywhere). No Worker invocation, no cold start, no per-request render cost. After login, navigation is client-side with module preloading.
- **No SEO requirement** behind auth, which is the one thing SSR buys. boring-signal keeps SSR because its feed *is* the product page; the admin is a tool.
- React is the ecosystem where the rest of the stack lives (shadcn, TanStack, React Hook Form) — the "most popular toolkit" requirement is a React-shaped market.

Trade-off acknowledged: SSR would make the *first* authenticated paint marginally faster and enable server-driven UI state. Given R5 and the tiny data volumes of an admin, SPA mode wins; SSR mode (`ssr: true` on Pages Functions) is a config flip away if ever wanted, no rewrite needed.

### 5.2 API layer — Hono on Pages Functions

Hono (110M weekly downloads, 33.3k stars) is the most popular Workers/Pages framework: ~14KB, zero deps, Zod-validated routes, and **typed RPC** (`hc`) so the SPA gets end-to-end request/response types with no codegen. boring-signal's hand-rolled router is right for its 25-route Worker; the admin API wants validation and types for free. Alternative: hand-rolled router for zero-dependency consistency — noted, not recommended here (R2).

### 5.3 Auth — Better Auth

| Library | npm weekly | Stars | Magic link | No-registration | Cloudflare/D1 | Notes |
|---|---|---|---|---|---|---|
| **Better Auth** | 19.3M | 31.0k | ✅ plugin | ✅ `disableSignUp` | ✅ auto-detects a raw D1 binding | **Chosen** |
| Auth.js (`next-auth`) | 8.4M | 22k | ✅ email provider | semi | ⚠️ Next.js-centric; CF needs workarounds | Popular but the wrong shape |
| Lucia | — | 9k | DIY | DIY | ✅ | Deprecated; author points to Better Auth |
| Clerk / WorkOS | SaaS | — | ✅ | ✅ | ✅ | External SaaS, not "same infra" (R1) |

Better Auth specifics that fit the requirements (verified against current source/docs):

- `magicLink({ sendMagicLink, expiresIn, disableSignUp: true, storeToken: "hashed" })` — the plugin sends a **single-use token** (atomically consumed on verify, minting at most one session), hashed at rest in the `verification` table, with a built-in per-IP rate limit (default 5/60s).
- `database: env.DB` — a **raw D1 binding is auto-detected** by the built-in Kysely adapter; D1's `batch()` is used for atomicity (same convention boring-signal's AGENTS.md mandates).
- `admin()` plugin adds `role`/`banned` columns: `defaultRole: "user"`, `adminRoles: ["admin"]` — the middleware just checks the session role.
- Client: `better-auth/react` `authClient` handles cookie sessions and the magic-link verify navigation.

### 5.4 Email — Cloudflare Email Sending

**Chosen: Cloudflare Email Sending** (Workers binding, free plan), with Resend kept as a documented fallback behind the same `sendMagicLink` interface.

| Provider | Free tier | Recipient restrictions | Popularity |
|---|---|---|---|
| **Cloudflare Email Sending** (chosen) | Free (beta) | **Recipients must be verified destination addresses** | Same infra (R1), zero third-party dep |
| Resend (fallback) | 100 emails/day, 3k/month | None — any address | 16.2M weekly, the default in Better Auth docs |
| Postmark / Mailgun / SES | No meaningful free tier / not CF | — | — |

Why it fits this app despite the restriction:

- **There is no registration**, so the recipient set is exactly the seeded admins — a fixed list that the operator verifies once in the Cloudflare dashboard. Verified-address sending is free; no API key from a third party, no data leaves Cloudflare.
- The zone `signal.boringcode.dev` is already on Cloudflare, satisfying the domain requirement; the from address is on that zone (e.g. `signal@signal.boringcode.dev`).
- **Operational note (must be in the runbook)**: every future admin's address must be verified in the Cloudflare dashboard before their first magic link works. If this friction ever becomes the bottleneck — e.g. the operator list grows long — swap the `sendMagicLink` implementation to Resend; auth logic does not change.
- Email Sending is in **beta**; the risk is bounded by the same swappable interface.

The email itself stays minimal: plain text, the magic link only, no HTML/tracking, `Reply-To: hi@boringcode.dev`.

### 5.5 Data layer — direct D1 (both databases) + Drizzle for the admin DB

- **boring-signal's D1**: plain SQL through thin repository modules — a read repository over the whole schema, and a **write repository scoped to feed management** (`feeds`, `feed_icons`, `items`, `sync_state`, `refresh_locks`). No ORM, no schema duplication beyond the models used, and the SQL dialect is already understood in this org. The invariants come from boring-signal's code and are pinned here as a contract (§7): lock before delete, one `DB.batch` per mutation, 20-feed cap at the write path.
- **`boring-signal-admin` D1 (auth)**: **Drizzle ORM** (46.8M weekly vs Prisma 24.1M; 36.5k stars) — type-safe schema, migrations as plain SQL applied with `wrangler d1 migrations apply` (same workflow boring-signal uses). Better Auth accepts the raw D1 binding directly, so Drizzle only describes the admin's own tables.
- **Refresh triggers**: the admin binds boring-signal's `REFRESH_QUEUE` as a **producer only** (it never consumes) and publishes version-1 refresh messages with the shape boring-signal's cron uses. boring-signal's consumer keeps doing the work — the admin neither fetches feeds itself nor bypasses its locks.

### 5.6 UI — Tailwind v4 + shadcn/ui + TanStack

- **Tailwind CSS v4** (175M weekly): utility CSS compiles to ~10KB gzip for an admin; no runtime.
- **shadcn/ui** (129.8k stars, the most popular component approach): components are *copied source*, so unused ones never ship — directly serves R5. Components used: button, input, card, table, dialog, dropdown, form, badge, select, sonner (toasts), tabs, charts.
- **TanStack Query** (86M) for server state (stale-while-revalidate, optimistic updates for feed toggles), **TanStack Table** (35.7M) for data grids, **React Hook Form + Zod** (61.6M / 434M) for forms — Zod schemas shared with the Hono API validation.
- **Recharts** (64.6M) via shadcn charts for item-count/health trends; **lucide-react** (133.9M) icons are per-icon imports (tree-shaken).
- System font stack (like boring-signal): zero font bytes.

## 6. Auth design — passwordless magic link, no registration

> **Implementation note (2026-12-05):** shipped as a one-time code, not a link.
> The admin is installable as an app; an emailed link opens in the browser (and
> on iOS a home-screen app has storage isolated from Safari), so the email
> carries a 6-digit code the app verifies through Better Auth's `emailOTP`
> plugin. The rest of this section describes the original link design.

### 6.1 Flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant F as Pages Functions
    participant D as D1 (admin)
    participant E as CF Email Sending
    B->>F: POST /api/auth/sign-in/email {email, turnstileToken}
    F->>F: verify Turnstile token
    F->>D: user WHERE email = ?
    alt unknown email (disableSignUp)
        F-->>B: 200 {ok} — generic "if your email is registered, check your inbox"
    else known email
        F->>D: INSERT verification (hashed token, expires_in 600s)
        F->>E: sendMagicLink(email, url) via EMAIL binding
        E-->>B: email with https://admin.signal.boringcode.dev/api/auth/magic-link/verify?token=…&callbackURL=/
    end
    B->>F: GET /api/auth/magic-link/verify?token=…
    F->>D: consume token (atomic, single-use) → mint session
    F-->>B: Set-Cookie: better-auth.session_token (httpOnly, Secure, SameSite=Lax, 7d) → 302 to callbackURL
    B->>F: GET /api/auth/get-session
    F-->>B: {user: {email, role: "admin"}, session}
    Note over B: SPA renders app (role-gated routes) or redirects to /login
```

Design points:

- **No registration path exists.** No sign-up route, no `POST /sign-up` exposure, `disableSignUp: true` on the magic-link plugin. The only way a user row appears is the seed script. Unknown-email responses are **indistinguishable from success** so the login form leaks nothing about the seed list.
- **Token security**: 10-minute expiry (`expiresIn: 600`), single-use (Better Auth consumes the token atomically — a used or expired link can mint nothing), `storeToken: "hashed"` so a D1 leak doesn't yield live links. The email carries only the token, never a redirect target (callbackURL is server-side).
- **Session**: cookie-based, `httpOnly` + `Secure` + `SameSite=Lax`, 7-day expiry with rolling refresh. No tokens in `localStorage` (XSS-immune by construction).
- **Rate limiting**: Better Auth's built-in per-IP limit (5/60s) + **Turnstile** on the login form (free, unlimited, same infra) + Email Sending's own quotas. Cloudflare's WAF rate rules are a paid add-on; boring-signal's runbook makes the same note — a KV per-email cooldown (max 3 sends/15 min) covers the abuse case on the free tier.
- **Authorization**: every `/api/*` route except `/api/auth/*` runs the session gate, then the role check (`session.user.role ∈ adminRoles`). The SPA mirrors this with a route-level `_authed` layout, but the *API is the security boundary* — the SPA is public static files.
- **Email hardening**: plain-text email, no external images/trackers, `Reply-To: hi@boringcode.dev`, and a "not you? ignore this email" line. The link goes to the real admin domain only.

### 6.2 Seeding `phatpham9@gmail.com` as admin (R4)

No registration means seeding is the *only* way in. Options: a D1 migration, or an idempotent script run in the deploy workflow. **Chosen: idempotent seed script** (`npm run db:seed`), executed by the deploy workflow after migrations, because it can also seed future operators without a schema migration per person:

```sql
-- db/seed.sql (applied via `wrangler d1 execute boring-signal-admin --remote --file`)
INSERT INTO user (id, name, email, "emailVerified", role, "createdAt", "updatedAt")
VALUES ('seed-admin-0001', 'Phat Pham', 'phatpham9@gmail.com', 1, 'admin',
        strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))
ON CONFLICT(email) DO NOTHING;
```

The email is overridable via `ADMIN_SEED_EMAIL` (default `phatpham9@gmail.com`) so future admins are added without editing code; each new admin's first login is just "enter email, click the link" — **after verifying their address for Email Sending** (§5.4). `emailVerified = 1` is required so magic links work immediately. (The literal email lives in a public repo — acceptable for an admin allowlist; the D1 row itself is the access grant, and links only ever go to the listed address.)

### 6.3 Admin database (new D1: `boring-signal-admin`)

Better Auth standard tables plus the admin plugin's role columns:

```
user        (id, name, email, emailVerified, image, createdAt, updatedAt,
             role, banned, banReason, banExpires)          -- role from admin plugin
session     (id, expiresAt, token, ipAddress, userAgent, userId, createdAt, updatedAt)
account     (id, accountId, providerId, userId, …)          -- unused now, future OAuth
verification(id, identifier, value, expiresAt, createdAt, updatedAt)
```

Optional additions later: `audit_log` (admin actions: feed added/removed, refresh triggered — a `DB.batch` insert from the API layer; boring-signal has no audit log today, this would be the admin's own).

## 7. Admin feature scope

### MVP (what the proposal commits to)

| Screen | Reads (D1, direct) | Mutations (direct D1 / queue, no HTTP to boring-signal) |
|---|---|---|
| **Dashboard** | item counts, per-source `sync_state` health, latest digest | "Refresh all" → publish one `{version:1, source, runId, weekly:false}` message per source to `REFRESH_QUEUE` |
| **Sources & health** | `sync_state` rows, health derivation inputs, `last_error_kind`, consecutive failures | per-source refresh → publish one queue message for that source |
| **Feeds** | `feeds` rows + `feed_icons` | add → `INSERT` + one queue message for first fetch; remove → acquire `refresh_locks` row for `feed:<id>`, then one `DB.batch` deleting feed + its `items` + `sync_state` + lock; OPML import → batched `INSERT`s under the 20-feed cap; enable/disable → `UPDATE feeds.enabled` |
| **Items** | `items` via FTS-capable `SELECT`s, item detail | — (read-only) |
| **Digests** | `digests` history | — (generation stays in boring-signal's Workflow) |
| **Saved articles** | per-key usage (count, bytes, newest) | — (read-only) |
| **Login** | — | magic link (section 6) |

The feed-mutation rules replicate boring-signal's tested behavior ([`feedsAdmin.ts`](https://github.com/boringcode-dev/boring-signal/blob/main/platforms/cloudflare/src/feedsAdmin.ts), [`repository.ts`](https://github.com/boringcode-dev/boring-signal/blob/main/platforms/cloudflare/src/repository.ts)) and are pinned in this repo as a contract with tests: cap at the write path, dedupe by URL, lock-guarded removal, delete-the-feed-and-its-rows in one `DB.batch`. A schema-version comment + `SELECT 1` health check surface drift.

Refresh semantics: messages published by the admin carry a fresh `runId` (epoch ms of the action), so boring-signal's consumer settles the run exactly like a cron run — including starting its maintenance Workflow afterwards, whose steps are windowed/idempotent (weekly prune, bounded embedding backfill, 12-hour digest window), so an admin-triggered refresh is safe outside cron hours.

### Later (explicitly out of MVP scope)

- **Remove boring-signal's public feed-management endpoints** (`POST /api/feeds`, `DELETE /api/feeds/:id`, `POST /api/feeds/opml`, and `POST /api/refresh` if unused elsewhere) — a boring-signal-side follow-up once this admin owns the feature; not blocking for MVP.
- Runtime config editing (`SIGNAL_*` vars) — env-bound in wrangler.toml; changing them means a redeploy. A read-only view of `APP_VERSION` and limits is in scope; editing via the Cloudflare API is not (would need a CF API token with write scope — against least-privilege).
- CF Access as a belt-and-braces second gate (free, 50 seats): cheap to add later; Better Auth alone is sufficient for the MVP.
- If the duplicated feed-mutation contract ever drifts, extract a shared package (or git submodule) for the lock/batch logic instead of copying it.

## 8. Bundle size & performance strategy (R5)

### Targets

| Metric | Target | How |
|---|---|---|
| Initial JS | **≤ 60 KB gzip** (login + shell) | React 19 + RR7 SPA mode, route-level lazy loading, no RSC runtime |
| CSS | ≤ 15 KB gzip | Tailwind v4 utilities-only build; shadcn sources tree-shaken |
| TTFB | < 50 ms globally | Static CDN HTML shell, Brotli, HTTP/3 |
| LCP | < 1.2 s | No render-blocking requests; system fonts; skeleton UI |
| INP | < 150 ms | No hydration storm — only the login view hydrates first |
| Per-route JS | ≤ 40 KB gzip | Lazy chunks per route; charts/table modules load with their route |

### Techniques

1. **SPA mode means zero server work per page load.** HTML is a static ~1KB shell; every byte of JS is hashed and `immutable`-cached (mirror boring-signal's `_headers` pattern), so repeat visits hit CDN cache and navigation is instant.
2. **Route-level code splitting + prefetch**: React Router lazy routes (`route.lazy()`), `Link prefetch="intent"` so hovering a nav item preloads its chunk; TanStack Query prefetches the next page of tables.
3. **Tree-shaking discipline**: per-icon lucide imports, no component-library barrel imports; shadcn is local source so unused components are simply absent.
4. **CI budget**: `vite-bundle-analyzer` in CI with a hard budget (fail > 70 KB initial gzip, > 50 KB any route chunk); a Lighthouse/Playwright perf smoke against the Pages preview URL mirrors boring-signal's own performance bake-off culture ([their doc](https://github.com/boringcode-dev/boring-signal/blob/main/docs/2026-12-03-performance-optimization-design.md)).
5. **No third-party scripts at all**: no analytics, no CDN fonts, no embeds — consistent with boring-signal's zero-tracker stance and keeps the CSP strict (`script-src 'self'`).

The honest trade-off vs boring-signal's ~15KB hand-rolled UI: the admin pays ~45KB for React. That buys the entire shadcn/TanStack ecosystem, typed RPC, and maintainable CRUD — the right price for a tool that is modified, not a feed page that is loaded. If R5 ever becomes existential, SvelteKit remains the documented escape hatch.

## 9. Repository structure

```
boring-signal-admin/
├── app/                       # React Router SPA (framework mode, ssr: false)
│   ├── root.tsx               # shell, providers, error boundary
│   ├── login.tsx              # email + Turnstile, generic success message
│   └── routes/
│       ├── _authed.tsx        # session gate + role check + app layout
│       ├── _authed.dashboard.tsx
│       ├── _authed.sources.tsx
│       ├── _authed.feeds.tsx
│       ├── _authed.items.tsx
│       ├── _authed.digests.tsx
│       └── _authed.saved.tsx
├── components/ui/             # shadcn components (copied source)
├── functions/                 # Pages Functions (Hono)
│   ├── [[path]].ts            # Hono app: /api/* routes, session+role middleware
│   └── server/
│       ├── auth.ts            # betterAuth config (D1 binding, magicLink, admin)
│       ├── d1-read.ts         # SELECT repository over boring-signal's D1
│       ├── d1-feeds.ts        # feed mutations: lock + batch + cap contract
│       ├── queue.ts           # REFRESH_QUEUE producer (version-1 messages)
│       └── email.ts           # sendMagicLink via CF Email Sending (swappable)
├── db/
│   ├── schema.ts              # Drizzle schema (admin tables + auth tables)
│   ├── migrations/            # wrangler d1 migrations
│   └── seed.sql               # admin seed (ADMIN_SEED_EMAIL)
├── public/
├── vite.config.ts
├── wrangler.toml              # Pages config: 2 D1 bindings, queue producer, email binding
└── package.json
```

Mirrors boring-signal's conventions: strict TypeScript, 2-space/double-quote style, conventional commits, `npm run typecheck && npm test` in CI. Adds what boring-signal deliberately skipped: ESLint + Prettier (per org-wide rules) and Playwright for the login E2E.

## 10. CI/CD

Mirror boring-signal's three-workflow shape:

1. **`ci.yml`** — install → ESLint/Prettier → `tsc --noEmit` → vitest (unit + Hono API tests with a stubbed D1, plus tests pinning the feed-mutation contract and queue message shape) → bundle-budget check.
2. **`preview-branch-cloudflare.yml`** — on PR: build, apply migrations to a preview D1, `wrangler pages deploy` to a preview alias → comment with the URL. (The Pages GitHub integration can do previews automatically; a workflow keeps migration/seed control explicit.)
3. **`deploy-cloudflare.yml`** — on main: secrets validation → tests → `wrangler d1 migrations apply --remote` → `db:seed` → `wrangler pages deploy`. Same gate order as boring-signal's deploy workflow.

Secrets (never in repo): `TURNSTILE_SECRET_KEY` and the Cloudflare API token for CI (least-privilege: this Pages project + the two D1 databases). No email API key, no `REFRESH_SECRET` — Email Sending is a binding and refresh goes through the queue producer. Turnstile site key is public by design. `ADMIN_SEED_EMAIL` is a plain var.

## 11. Security checklist

- **Session security**: httpOnly/Secure/SameSite cookies; hashed single-use magic-link tokens; rolling 7-day expiry; logout revokes server-side.
- **Enumeration**: identical response for unknown vs known emails; generic login-form messaging.
- **API boundary**: session + role middleware on every `/api/*` route except `/api/auth/*`; Zod validation on all inputs (shared schemas); consistent RFC 7807-style error JSON.
- **Headers**: CSP `default-src 'self'` (no `unsafe-inline` needed — Vite emits hashed files), `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS at the zone — mirroring boring-signal's `securityHeaders.ts` posture.
- **CSRF**: Better Auth validates the Origin on state-changing requests; SameSite=Lax cookies are the second layer.
- **Email abuse**: Turnstile + built-in rate limit + KV per-email cooldown + provider quota; magic links never trigger state changes, only session minting.
- **D1 write scope**: the boring-signal D1 binding is read/write, so discipline is enforced in code and tests — the write repository only touches `feeds`, `feed_icons`, `items`, `sync_state`, and `refresh_locks`, always through the lock + `DB.batch` contract; no other tables are writable from this codebase.
- **Queue scope**: the `REFRESH_QUEUE` binding is producer-only — the admin can enqueue refresh work but can never consume, ack, or dead-letter boring-signal's messages.
- **XSS**: no `dangerouslySetInnerHTML` on admin surfaces; item summaries rendered as text; CSP blocks inline scripts.
- **Supply chain**: boring-signal's dependency-minimalism applies here too — every dependency in the table above is individually justified; `npm audit` in CI.

## 12. Milestones

| Phase | Scope | Deliverable |
|---|---|---|
| M1 | Scaffold: Vite + RR7 SPA + Tailwind + shadcn + strict TS + ESLint + CI skeleton | Repo builds, deploys a hello shell to Pages |
| M2 | Auth: Better Auth + admin D1 + seed + CF Email Sending + Turnstile + login page + API middleware | `phatpham9@gmail.com` logs in via magic link (R3, R4) |
| M3 | Read-only screens: dashboard, sources/health, items, digests, saved | Direct-D1 reads behind auth |
| M4 | Mutations: refresh via queue publish, feed add/remove/OPML/toggle via direct D1 (lock + batch + cap contract) | Admin is the only feed writer; no HTTP calls to boring-signal |
| M5 | Hardening: bundle-budget CI, CSP enforcement, Playwright login E2E, preview deploys | R5 verified with numbers |

Each milestone is independently deployable; M2 already yields the seeded admin login. M4 unblocks the boring-signal follow-up that removes its public feed endpoints.

## 13. Open decisions

Resolved during review (2026-12-03): domain `admin.signal.boringcode.dev` and **Drizzle ORM** for the admin's own DB.

1. **CF Access as a second gate** — defer (free, 50 seats); add later if desired.
2. **Cross-repo contract ownership** — the queue message shape (v1) and feed-mutation invariants are duplicated by design with tests pinning them; if drift becomes real, extract a shared package or pin boring-signal to a documented contract version. The boring-signal-side removal of its public feed endpoints is a follow-up in that repo, unblocked by M4.

## 14. References

- boring-signal architecture: [`docs/ARCHITECTURE.md`](https://github.com/boringcode-dev/boring-signal/blob/main/docs/ARCHITECTURE.md), [`platforms/cloudflare/wrangler.toml`](https://github.com/boringcode-dev/boring-signal/blob/main/platforms/cloudflare/wrangler.toml)
- boring-signal contracts this repo relies on: [`refreshQueue.ts`](https://github.com/boringcode-dev/boring-signal/blob/main/platforms/cloudflare/src/refreshQueue.ts) (message schema), [`feedsAdmin.ts`](https://github.com/boringcode-dev/boring-signal/blob/main/platforms/cloudflare/src/feedsAdmin.ts) (feed mutation rules), [`repository.ts`](https://github.com/boringcode-dev/boring-signal/blob/main/platforms/cloudflare/src/repository.ts) (removeFeed batch)
- Cloudflare pricing/limits: [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [Pages](https://developers.cloudflare.com/pages/platform/limits/), [Email Sending](https://developers.cloudflare.com/email-routing/sending-email/)
- Better Auth: [magic-link plugin](https://github.com/better-auth/better-auth/blob/main/docs/content/docs/plugins/magic-link.mdx), [database docs](https://github.com/better-auth/better-auth/blob/main/docs/content/docs/concepts/database.mdx) (D1 auto-detection)
- Popularity: npm weekly downloads via the npm registry API and GitHub stars, measured 2026-12-03
