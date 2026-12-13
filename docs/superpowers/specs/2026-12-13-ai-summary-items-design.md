# AI Summary in the Admin — Items Surfaces

Date: 2026-12-13 · Status: awaiting approval · Owner: Phat Pham

## Intent

boring-signal's preview panel now generates one-click AI summaries (a TL;DR
line + 3–5 bullets) and caches them in D1 `item_summaries` for seven days.
Readers only regenerate a row once it is older than the window, on their next
click. The admin should show these summaries where items are already browsed
— the item detail sheet and the items table — plus report the table's size on
the System page.

Success: an operator opening any item can see the stored AI summary, which
model produced it, when, and whether it is still fresh — with no writes, no
AI calls, and no new service calls to the reader.

## Goals

- Item detail sheet: an "AI summary" section with the stored markdown
  rendered safely (TL;DR + bullets), a fresh/stale badge, model, and
  generation date; a clear empty state when no summary exists.
- Items table: an at-a-glance marker on rows that have a summary, colored by
  freshness.
- System page: `item_summaries` row in the Tables card (count + payload-size
  estimate), matching the existing small-table pattern.

## Non-goals

- No generation, regeneration, or purge controls. The admin's write charter
  stays feed management only; generation lives in boring-signal behind its
  per-IP rate limit and the shared Workers AI neuron budget.
- No dedicated Summaries page, coverage/orphan metrics, or dashboard stat.
- No markdown library or HTML rendering of model output.

## Anti-goals

- Markdown from the model rendered as HTML (XSS risk).
- An admin endpoint that fetches or summarizes arbitrary URLs.
- A list response that grows by more than ~50 KB per page (25 items × 2,000
  char cap).

## Constraints and facts (verified 2026-12-13)

- The admin binds boring-signal's D1 as `DB_SIGNAL`; reads cover the whole
  schema (writes are confined to feed management by the repository layer).
- Schema: `item_summaries(url PRIMARY KEY, summary_markdown, model,
created_at)` — migration `0022_create_item_summaries.sql`.
- Freshness is defined in boring-signal `core/summarize.ts`
  (`SUMMARY_MAX_AGE_MS = 7 days`): null or unparseable `created_at` counts as
  stale. The admin mirrors this logic; the constant is duplicated with a
  comment pointing at the source.
- Output is constrained by the signal parser: one TL;DR paragraph + 3–5
  `- ` bullets, 40–2,000 chars, ≤200 words. The admin can rely on that shape
  but must still render defensively.
- `items.url` is not unique (`UNIQUE(source, external_id)`), but
  `item_summaries.url` is the PK, so a LEFT JOIN on `url` yields at most one
  summary per item row. Duplicate URLs (same article in two sources) share
  one summary — correct, since the summary is keyed by URL upstream.
- boring-signal's weekly prune deletes old items but not their summary rows;
  orphans can exist. Out of scope here (nothing displays orphan counts).
- Freshness must be computed server-side per request: "fresh" is relative to
  read time, not generation time.

## Approaches considered

1. **Items surfaces, read-only (chosen).** Extend `ItemDto` with a nullable
   `aiSummary`, render it in the detail sheet, mark rows in the table, and
   add the System row. Small, no new bindings, answers "what did the AI say
   about this item?" where the operator already looks.
2. **Dedicated Summaries page.** Coverage %, stale list, model mix, orphan
   counts, search. Real operational value but a larger surface; deferred
   until the items surfaces exist and prove useful.
3. **Regenerate/purge controls.** Expands the admin's write charter into
   signal-owned tables, needs a cross-service call (the admin has no AI
   binding) or duplicated preview machinery, and spends neurons. Rejected.

## Design

### Shared DTO — `shared/reads.ts`

```ts
export interface ItemAiSummaryDto {
  markdown: string;
  model: string;
  generatedAt: string;
  /** Within boring-signal's 7-day window at read time. */
  fresh: boolean;
}

// ItemDto gains:
aiSummary: ItemAiSummaryDto | null;
```

### Read layer — `functions/server/d1-read.ts`

- `SUMMARY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000`, with a comment pointing at
  boring-signal `core/summarize.ts` (kept in sync manually).
- Export `isSummaryFresh(createdAt: string | null, nowMs: number): boolean` —
  exactly mirrors the signal semantics.
- `ITEM_COLUMNS` gains three aliases:
  `item_summaries.summary_markdown AS ai_summary_markdown`,
  `item_summaries.model AS ai_summary_model`,
  `item_summaries.created_at AS ai_summary_created_at`.
- `listItems` adds `LEFT JOIN item_summaries ON item_summaries.url = items.url`
  (alongside the existing optional `items_fts` join). A URL-keyed PK lookup
  per row; no index needed.
- `itemRowToDto` gains a `nowMs` parameter and maps `aiSummary` when
  `ai_summary_created_at` is present (null row → `null`), computing `fresh`
  with `isSummaryFresh`.
- `listItems` passes one `Date.now()` for the whole page.

The API route (`GET /api/items`) is unchanged; the response simply carries the
new field.

### UI — `app/routes/items.tsx`

- Rename the existing "Summary" heading in the detail sheet to
  **"Feed summary"** (it is the RSS-provided excerpt) so the two are not
  confused.
- New **"AI summary"** section above it:
  - Present: a `Badge` (`success` "fresh" / `warning` "stale"), a meta line
    `{model} · generated {formatDateTime(generatedAt)}` plus
    ` · refreshes {formatDateTime(generatedAt + 7d)}` when fresh or
    ` · regenerates on next reader open` when stale, and the rendered content.
  - Absent: muted text — "No AI summary yet — readers generate one on demand
    from the preview panel."
- Content renderer: a small local, line-based renderer. Lines starting with
  `- ` become `<ul><li>` items; other non-empty lines become paragraphs.
  Common inline emphasis markers (`**`, `__`, single `*`/`_` pairs) are
  stripped to plain text. Never `dangerouslySetInnerHTML`; links and HTML in
  model output render as text.
- Items table: when `item.aiSummary` exists, a lucide `Sparkles` icon in the
  Title cell (before the title), colored by freshness
  (`text-[var(--success)]` fresh / `text-[var(--warning)]` stale), with
  `title` and visually-hidden text "AI summary — fresh/stale". No new column.

### System page — `functions/server/d1-system.ts`

Add one query in `getTableUsage`'s `Promise.all` and one entry in the returned
array:

```sql
SELECT COUNT(*) AS total,
       COALESCE(SUM(LENGTH(url) + LENGTH(summary_markdown) + LENGTH(model)), 0) AS bytes
FROM item_summaries
```

`countSource: "count"`, same as `digests` and `saved_articles`.

### What's left to the builder

- Exact icon placement/color tokens and meta-line copy.
- Renderer edge cases (empty markdown, lines longer than the sheet, bullet
  markers other than `- `).
- Whether the toast/empty state wording matches the rest of the sheet copy.

## Tests

- `tests/items.spec.ts` (extended): `isSummaryFresh` boundaries (6 days →
  fresh, 8 days → stale, null/unparseable → stale); the captured `listItems`
  SQL contains the `LEFT JOIN item_summaries` and the three aliases.
- `tests/system.spec.ts` (extended): `getTableUsage` issues the
  `item_summaries` query and returns the new row.
- `npm run typecheck && npm run lint && npm run test`.
- Manual: `npm run dev` against local D1 seeded with at least one fresh and
  one stale summary row; verify the sheet, the marker, the empty state, and
  the System row. Also verify an item whose URL has no summary stays clean.

## Risks

- **Constant drift:** if boring-signal changes the TTL, the admin badge
  follows only after a manual sync. The comment in `d1-read.ts` names the
  upstream file.
- **Payload growth:** worst case 25 × 2 KB of markdown per items page — well
  within budget and only for summarized items.
