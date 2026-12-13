# Article Preview in the Item Sheet + AI Summary Metrics — Design

Date: 2026-12-13 · Status: approved in scope (user chose cache-first + fetch; metrics proposed) · Owner: Phat Pham

## Intent

Two additions to the admin:

1. The item detail sheet gains an **Article preview** section. When boring-signal's edge cache already holds a preview for that article (a reader opened it in the last 30 minutes in the same colo), the content renders immediately at zero cost. On a miss, a **Fetch preview** button runs signal's `/api/preview` pipeline only when clicked.
2. The System page gains an **AI summaries** card (total / fresh / stale / model mix / oldest / newest) and a **Workers AI neurons** row in the free-tier budget card.

## Facts (verified 2026-12-13)

- Neither app uses KV. Durable state lives in D1; ephemeral caches use the Cache API.
- Preview blocks exist only in signal's Cache API under the synthetic key
  `preview:v11:<normalized-url>` (TTL 1800 s, 300 s when empty), per colo.
- Both apps are served on the `boringcode.dev` zone (`signal.boringcode.dev`, `admin.signal.boringcode.dev`), so the admin's Pages Function can read signal's cache entries from the same zone cache namespace.
- Signal's cache write is owned by signal; the admin never writes it. A click-triggered proxy fetch lets signal populate it as usual.
- `aiInferenceAdaptiveGroups { sum { totalNeurons } }` is available through the existing `CF_ANALYTICS_API_TOKEN` (verified: 706.67 neurons in the last 24 h).

## Goals

- Preview section: cache-first read, explicit fetch on miss, defensive block rendering (text nodes only, sanitized hrefs and image srcs), 429/5xx handled with readable messages.
- System metrics: summary freshness and model mix from `item_summaries`; Workers AI neurons (24 h) against the free 10,000/day limit.
- No writes to signal tables or signal cache; no new bindings; no KV.

## Non-goals

- Auto-generating previews on sheet open (explicitly rejected: spends extraction/AI/Browser Run budget and the 20/min preview limit).
- Preview-cache hit statistics (not observable), coverage/orphan summary metrics (no URL index on `items`), rate-limit configuration display.
- Rendering fidelity beyond the stored block types; no markdown library.

## Design

### Endpoint — `GET /api/items/:id/preview[?fetch=1]`

- `id` must be a positive integer; the item must exist (404 otherwise). The URL used is always the stored `items.url`, never client input.
- Normalize the URL exactly like signal (`http/https`, no credentials, ports 80/443 only, private hostnames rejected). No valid normalization → 422.
- Build the same synthetic cache key as signal and read `caches.default`. A hit returns the parsed payload with `cached: true` and never calls signal.
- A miss without `fetch=1` returns `{ cached: false, blocks: [], reason: "not_cached" }` (200).
- A miss with `fetch=1` proxies `${SIGNAL_ORIGIN}/api/preview?url=…` server-side (25 s timeout), maps signal's problem statuses (404/422 → 422, 429 → 429 with retry hint, 502/504 → 502), and returns the normalized payload with `cached: false`. The admin does not write signal's cache.
- Responses are `Cache-Control: no-store`.

### Shared types — `shared/reads.ts`

`PreviewSegmentDto`, `PreviewBlockDto` (plain/rich text, code, image, table — mirroring signal's `PreviewBlock`), and `ArticlePreviewDto { cached, url, title, siteName, byline, publishedAt, readingMinutes, blocks, reason }`.

### Server helpers — `functions/server/preview.ts`

- `normalizePreviewUrl(raw)` and `signalPreviewCacheRequest(target)` mirroring signal's `core/preview.ts` / `edgeCache.ts` (v11 constant duplicated with a pointer comment).
- `normalizePreviewPayload(raw)` defensively narrows signal's JSON into `ArticlePreviewDto`: drops unknown block types and malformed entries, caps block count, keeps only string fields. Never throws.

### Environment

`SIGNAL_ORIGIN` in `wrangler.toml` `[vars]` (`https://signal.boringcode.dev`), typed in `Bindings`; the fetch path returns 503 when absent.

### UI — `app/routes/items.tsx`

An **Article preview** section between "Feed summary" and the metadata list:

- Query `/api/items/:id/preview` when the sheet opens.
- Cached → header line (site · byline · reading time) and the block renderer.
- Miss → muted "Not in the preview cache…" plus a **Fetch preview** button; the mutation result replaces the query data. Errors (rate limit, unavailable) render inline.
- Renderer: headings, paragraphs, grouped bullet lists, blockquotes, inline segments (bold/em/code, sanitized links), code blocks, images (sanitized http(s) src only), simple tables. Everything is a text node; the only HTML elements are structural.

### System page

- `getSummaryStats(db, nowMs)` — one `GROUP BY model` query with a freshness `CASE`; returns total, fresh, stale, per-model counts, oldest/newest.
- `SummaryStatsDto` added to `SystemOverviewDto.summaries`; **AI summaries** card (three stats, model table, date range).
- Analytics: new `aiNeurons` metric from `aiInferenceAdaptiveGroups.sum.totalNeurons` (empty window = 0); budget card row against `FREE_TIER_LIMITS.aiNeuronsPerDay = 10_000`.

## Risks

- The cache key version (`preview:v11`) can drift from signal; a comment names the upstream file.
- Cross-worker cache reads are per-zone and per-colo; a miss simply shows the fetch button, so the fallback is graceful.
- The neurons metric depends on the analytics token and dataset availability; the budget card already degrades per metric.

## Revision 2026-12-13 — cache probe instead of a direct cache read

Production observation: the admin's Pages Function read of signal's `preview:v11` Cache API key missed even when the article had been previewed seconds earlier on the same device and colo. Root cause: Cache API storage is scoped per entrypoint — a Pages Function cannot read the signal Worker's `caches.default` entries — so the cross-runtime read could never hit.

The fix moves the probe to signal: `GET /api/preview?url=…&cached=1` returns the edge-cached payload or `404 { reason: "not_cached" }` without fetching, generating, consuming the rate limiter, or writing the cache (boring-signal#127), and the admin's cache-first path calls that probe server-side. The explicit `?fetch=1` path is unchanged (no `cached` flag). Deploy order: signal first, then this app.
