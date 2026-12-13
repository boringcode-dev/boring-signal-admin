# AI Summary Items Surfaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show boring-signal's stored AI summaries in the admin's items table and item detail sheet, plus an `item_summaries` row on the System page — read-only through the existing `DB_SIGNAL` binding.

**Architecture:** Extend `ItemDto` with a nullable `aiSummary` populated by a LEFT JOIN against `item_summaries` (keyed by URL, the table's primary key) in `listItems`; freshness is computed server-side per request. The UI renders the constrained TL;DR + bullets format with a small local parser — no markdown library, no HTML. No new endpoints, bindings, or writes.

**Tech Stack:** React Router 7 SPA, Hono Pages Functions, D1 (SQLite), TanStack Query, Tailwind, Vitest, Playwright (screenshots only).

**Spec:** `docs/superpowers/specs/2026-12-13-ai-summary-items-design.md`

## Global Constraints

- Read-only: no writes to `DB_SIGNAL` outside the existing feed-management path; no AI calls; no new bindings or dependencies.
- Never render model markdown as HTML — no `dangerouslySetInnerHTML`; all model output goes into text nodes.
- `SUMMARY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000` must match boring-signal's `core/summarize.ts`; it lives in `shared/reads.ts` (imported by both the SPA and the Pages Function) so the constant exists once in this repo. The comment names the upstream file.
- Freshness semantics (mirror signal's `isSummaryFresh`): null or unparseable `created_at` → stale; `now - created < 7 days` → fresh; exactly 7 days → stale.
- Prettier: double quotes, semicolons, 80 columns.
- Conventional commits, one commit per task.

## Review Focus

- Markdown containing HTML/`<script>`, CRLF, or markdown links → renders as plain text, no injection, no broken layout (Task 2 tests).
- Corrupt or unparseable `created_at` → treated as stale, never shown as fresh (Task 1 tests).
- One URL stored by two items (same article in two sources) → each row shows the same summary; the URL-PK LEFT JOIN cannot multiply rows (Task 1 SQL test; checked manually in Task 3).
- Empty summary, zero bullets, or `*`/`+` bullet markers → readable output, no crash (Task 2 tests).
- A maximum-length (~2,000 char) summary → sheet scrolls and wraps without breaking (Task 3 screenshot check).

---

### Task 1: Read model — DTO, freshness helper, summary join

**Files:**

- Modify: `shared/reads.ts`
- Modify: `functions/server/d1-read.ts`
- Test: `tests/items.spec.ts`

**Interfaces:**

- Consumes: nothing new.
- Produces:
  - `shared/reads.ts`: `export const SUMMARY_MAX_AGE_MS: number` (604_800_000); `export interface ItemAiSummaryDto { markdown: string; model: string; generatedAt: string; fresh: boolean }`; `ItemDto.aiSummary: ItemAiSummaryDto | null`.
  - `functions/server/d1-read.ts`: `export function isSummaryFresh(createdAt: string | null | undefined, nowMs: number): boolean`. `listItems` signature and `ItemPage` shape unchanged; each `ItemDto` now carries `aiSummary`.

- [ ] **Step 1: Write the failing tests in `tests/items.spec.ts`**

Add to the existing imports:

```ts
import {
  isSummaryFresh,
  listItems,
  parseItemTimeBound,
  type ItemTimeBound,
} from "../functions/server/d1-read";
```

Extend `captureDb` so it can return rows (currently hardcodes `{ results: [] }`):

```ts
function captureDb(results: unknown[] = []) {
  // ...same prepare/bind as today...
        async all() {
          return { results };
        },
  // ...
}
```

Add these describes:

```ts
describe("isSummaryFresh", () => {
  const NOW = Date.parse("2026-12-13T12:00:00.000Z");
  const DAY = 24 * 60 * 60 * 1000;

  it("treats rows younger than seven days as fresh", () => {
    expect(isSummaryFresh(new Date(NOW - 6 * DAY).toISOString(), NOW)).toBe(
      true,
    );
  });

  it("treats rows exactly seven days old as stale", () => {
    expect(isSummaryFresh(new Date(NOW - 7 * DAY).toISOString(), NOW)).toBe(
      false,
    );
  });

  it("treats older, null, and unparseable timestamps as stale", () => {
    expect(isSummaryFresh(new Date(NOW - 8 * DAY).toISOString(), NOW)).toBe(
      false,
    );
    expect(isSummaryFresh(null, NOW)).toBe(false);
    expect(isSummaryFresh("not-a-date", NOW)).toBe(false);
  });
});

const DAY = 24 * 60 * 60 * 1000;

const itemRow = {
  id: 1,
  source: "hackernews",
  external_id: "ai-1",
  title: "An item",
  url: "https://example.com/article",
  summary: "Feed excerpt.",
  author: null,
  score: null,
  comments_url: null,
  published_at: null,
  first_seen_at: "2026-12-01T00:00:00.000Z",
  source_rank: 0,
  ai_summary_markdown: null,
  ai_summary_model: null,
  ai_summary_created_at: null,
};

describe("listItems AI summaries", () => {
  it("joins the stored AI summary by url", async () => {
    const { db, captured } = captureDb();

    await listItems(db, { limit: 10, offset: 0 });

    const call = captured.at(0);
    if (!call) throw new Error("expected one prepared statement");
    expect(call.sql).toContain(
      "LEFT JOIN item_summaries ON item_summaries.url = items.url",
    );
    expect(call.sql).toContain(
      "item_summaries.summary_markdown AS ai_summary_markdown",
    );
    expect(call.sql).toContain("item_summaries.model AS ai_summary_model");
    expect(call.sql).toContain(
      "item_summaries.created_at AS ai_summary_created_at",
    );
  });

  it("maps a fresh stored summary onto the item", async () => {
    const generatedAt = new Date(Date.now() - 6 * DAY).toISOString();
    const { db } = captureDb([
      {
        ...itemRow,
        ai_summary_markdown: "TL;DR line.\n- one\n- two",
        ai_summary_model: "@cf/google/gemma-4-26b-a4b-it",
        ai_summary_created_at: generatedAt,
      },
    ]);

    const page = await listItems(db, { limit: 10, offset: 0 });

    expect(page.items[0]?.aiSummary).toEqual({
      markdown: "TL;DR line.\n- one\n- two",
      model: "@cf/google/gemma-4-26b-a4b-it",
      generatedAt,
      fresh: true,
    });
  });

  it("marks an old summary stale and maps a missing summary as null", async () => {
    const staleAt = new Date(Date.now() - 8 * DAY).toISOString();
    const first = captureDb([
      {
        ...itemRow,
        id: 1,
        ai_summary_markdown: "Old.",
        ai_summary_model: "m",
        ai_summary_created_at: staleAt,
      },
      { ...itemRow, id: 2, external_id: "ai-2" },
    ]);

    const page = await listItems(first.db, { limit: 10, offset: 0 });

    expect(page.items[0]?.aiSummary?.fresh).toBe(false);
    expect(page.items[1]?.aiSummary).toBeNull();
  });
});
```

Note: vitest `include` covers `tests/**/*.spec.ts`, so no config change is needed.

- [ ] **Step 2: Run the new tests to verify they fail**

Run: `npx vitest run tests/items.spec.ts -t "isSummaryFresh"`
Expected: FAIL — `isSummaryFresh` is not exported (import error).

- [ ] **Step 3: Implement the shared DTO additions in `shared/reads.ts`**

Update the file header comment (it currently says "Types only") to note the one runtime constant. Add near `ItemDto`:

```ts
/**
 * boring-signal's summary freshness window, mirrored from
 * platforms/cloudflare/../core/summarize.ts (SUMMARY_MAX_AGE_MS). Kept in
 * sync manually; both the read layer and the item sheet need it.
 */
export const SUMMARY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface ItemAiSummaryDto {
  markdown: string;
  model: string;
  generatedAt: string;
  /** Within the seven-day window at read time. */
  fresh: boolean;
}
```

Add to `ItemDto`:

```ts
/** Stored AI summary keyed by the item's URL; null when none exists. */
aiSummary: ItemAiSummaryDto | null;
```

- [ ] **Step 4: Implement the read layer in `functions/server/d1-read.ts`**

Import the constant and new type (extend the existing `@shared/reads` import). Add next to `ftsPhrase`:

```ts
/**
 * True when a stored summary is inside boring-signal's seven-day window.
 * Null or unparseable timestamps count as stale, matching the signal side,
 * so a corrupt row is never served as fresh.
 */
export function isSummaryFresh(
  createdAt: string | null | undefined,
  nowMs: number,
): boolean {
  if (!createdAt) return false;
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return false;
  return nowMs - created < SUMMARY_MAX_AGE_MS;
}
```

Extend `ItemRow` with:

```ts
ai_summary_markdown: string | null;
ai_summary_model: string | null;
ai_summary_created_at: string | null;
```

Extend `ITEM_COLUMNS` with:

```sql
  item_summaries.summary_markdown AS ai_summary_markdown,
  item_summaries.model AS ai_summary_model,
  item_summaries.created_at AS ai_summary_created_at
```

In `listItems`:

```ts
const summaryJoin =
  "LEFT JOIN item_summaries ON item_summaries.url = items.url";
// ...build the query as:
//   SELECT ${ITEM_COLUMNS}
//   FROM items
//   ${summaryJoin}
//   ${join}
//   ${where}
//   ${order}
//   LIMIT ? OFFSET ?
// ...then map with one clock read:
const nowMs = Date.now();
return {
  items: results.slice(0, limit).map((row) => itemRowToDto(row, nowMs)),
  hasMore,
  limit,
  offset,
};
```

Change `itemRowToDto(row: ItemRow, nowMs: number)` and add to its return value:

```ts
    aiSummary:
      row.ai_summary_created_at === null
        ? null
        : {
            markdown: row.ai_summary_markdown ?? "",
            model: row.ai_summary_model ?? "",
            generatedAt: row.ai_summary_created_at,
            fresh: isSummaryFresh(row.ai_summary_created_at, nowMs),
          },
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run tests/items.spec.ts`
Expected: PASS (all existing + new tests).

- [ ] **Step 6: Typecheck and lint**

Run: `npm run typecheck && npm run lint`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add shared/reads.ts functions/server/d1-read.ts tests/items.spec.ts
git commit -m "feat(items): expose stored AI summaries in the items read model"
```

---

### Task 2: AI summary markdown parser

**Files:**

- Create: `app/lib/ai-summary.ts`
- Test: `tests/ai-summary.spec.ts`

**Interfaces:**

- Consumes: nothing.
- Produces: `export type AiSummaryBlock = { type: "paragraph"; text: string } | { type: "bullets"; items: string[] }` and `export function parseAiSummaryMarkdown(markdown: string): AiSummaryBlock[]`.

- [ ] **Step 1: Write the failing tests in `tests/ai-summary.spec.ts`**

```ts
import { describe, expect, it } from "vitest";

import { parseAiSummaryMarkdown } from "../app/lib/ai-summary";

describe("parseAiSummaryMarkdown", () => {
  it("parses the TL;DR line and bullets into blocks", () => {
    expect(
      parseAiSummaryMarkdown("A short takeaway.\n\n- First\n- Second"),
    ).toEqual([
      { type: "paragraph", text: "A short takeaway." },
      { type: "bullets", items: ["First", "Second"] },
    ]);
  });

  it("accepts CRLF line endings and *, +, and - bullet markers", () => {
    expect(
      parseAiSummaryMarkdown("Line one\r\n* alpha\r\n+ beta\r\n- gamma"),
    ).toEqual([
      { type: "paragraph", text: "Line one" },
      { type: "bullets", items: ["alpha", "beta", "gamma"] },
    ]);
  });

  it("strips **bold**, __bold__, *em*, and _em_ but leaves snake_case", () => {
    expect(
      parseAiSummaryMarkdown(
        "**Bold** and __also bold__ and *star* and _em_ keep item_summaries_data",
      ),
    ).toEqual([
      {
        type: "paragraph",
        text: "Bold and also bold and star and em keep item_summaries_data",
      },
    ]);
  });

  it("keeps HTML and markdown links as plain text", () => {
    const input =
      "<script>alert(1)</script> see [docs](https://example.com/path_a)";
    expect(parseAiSummaryMarkdown(input)).toEqual([
      { type: "paragraph", text: input },
    ]);
  });

  it("returns no blocks for empty or whitespace-only input", () => {
    expect(parseAiSummaryMarkdown("")).toEqual([]);
    expect(parseAiSummaryMarkdown("  \n\t\n")).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/ai-summary.spec.ts`
Expected: FAIL — module `../app/lib/ai-summary` not found.

- [ ] **Step 3: Implement `app/lib/ai-summary.ts`**

```ts
// Line-based rendering for boring-signal's stored AI summaries. The server
// constrains output to a TL;DR paragraph plus "- " bullets, but this parser
// stays defensive: any line is readable, and all text is returned as plain
// strings for React to render as text nodes (never HTML).

export type AiSummaryBlock =
  { type: "paragraph"; text: string } | { type: "bullets"; items: string[] };

const BULLET = /^[-*+]\s+/;

/** Removes common inline emphasis markers without touching snake_case. */
export function stripInlineEmphasis(text: string): string {
  return text
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])/g, "$1");
}

export function parseAiSummaryMarkdown(markdown: string): AiSummaryBlock[] {
  const blocks: AiSummaryBlock[] = [];
  let bullets: string[] = [];

  const flushBullets = () => {
    if (bullets.length > 0) {
      blocks.push({ type: "bullets", items: bullets });
      bullets = [];
    }
  };

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") continue;
    if (BULLET.test(line)) {
      bullets.push(stripInlineEmphasis(line.replace(BULLET, "")));
      continue;
    }
    flushBullets();
    blocks.push({ type: "paragraph", text: stripInlineEmphasis(line) });
  }

  flushBullets();
  return blocks;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/ai-summary.spec.ts`
Expected: PASS.

- [ ] **Step 5: Typecheck and lint**

Run: `npm run typecheck && npm run lint`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add app/lib/ai-summary.ts tests/ai-summary.spec.ts
git commit -m "feat(items): parse AI summary markdown into safe blocks"
```

---

### Task 3: Items UI — detail sheet section and table marker

**Files:**

- Modify: `app/routes/items.tsx`
- Modify: `tests/e2e/signal-schema.sql` (add `items` and `item_summaries` fixtures for local preview)

**Interfaces:**

- Consumes: `ItemDto.aiSummary` and `SUMMARY_MAX_AGE_MS` from `@shared/reads`; `parseAiSummaryMarkdown` from `@/lib/ai-summary`.
- Produces: no new exports.

- [ ] **Step 1: Update `tests/e2e/signal-schema.sql`**

Append the two tables the items read path needs (columns limited to what `ITEM_COLUMNS` and the summary join use):

```sql
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  summary TEXT,
  author TEXT,
  score INTEGER,
  comments_url TEXT,
  published_at TEXT,
  source_rank INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  UNIQUE(source, external_id)
);

CREATE TABLE IF NOT EXISTS item_summaries (
  url TEXT PRIMARY KEY,
  summary_markdown TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

- [ ] **Step 2: Add the table marker in `app/routes/items.tsx`**

Add `Sparkles` to the lucide-react import and add the value imports:

```ts
import { SUMMARY_MAX_AGE_MS } from "@shared/reads";
import { parseAiSummaryMarkdown } from "@/lib/ai-summary";
```

In `ItemRow`, render before the title link inside the Title `<TableCell>`:

```tsx
{
  item.aiSummary ? (
    <span
      role="img"
      aria-label={
        item.aiSummary.fresh ? "AI summary — fresh" : "AI summary — stale"
      }
      title={item.aiSummary.fresh ? "AI summary — fresh" : "AI summary — stale"}
      className={
        item.aiSummary.fresh
          ? "mr-1.5 inline-flex align-text-bottom text-[var(--success)]"
          : "mr-1.5 inline-flex align-text-bottom text-[var(--warning)]"
      }
    >
      <Sparkles className="size-3.5" aria-hidden />
    </span>
  ) : null;
}
```

- [ ] **Step 3: Add the AI summary section in `ItemDetails`**

Rename the existing `<h3>Summary</h3>` to `Feed summary`, then add above it:

```tsx
<div className="space-y-2">
  <div className="flex items-center gap-2">
    <h3 className="text-sm font-medium">AI summary</h3>
    {item.aiSummary ? (
      <Badge variant={item.aiSummary.fresh ? "success" : "warning"}>
        {item.aiSummary.fresh ? "fresh" : "stale"}
      </Badge>
    ) : null}
  </div>
  {item.aiSummary ? (
    <>
      <AiSummaryContent markdown={item.aiSummary.markdown} />
      <p className="text-xs text-muted-foreground">
        {item.aiSummary.model} · generated{" "}
        {formatDateTime(item.aiSummary.generatedAt)}
        {freshnessSuffix(item.aiSummary)}
      </p>
    </>
  ) : (
    <p className="text-sm text-muted-foreground">
      No AI summary yet — readers generate one on demand from the preview panel.
    </p>
  )}
</div>
```

Add these module-level helpers/components in `items.tsx` (below `ItemDetails`):

```tsx
/** Fresh rows name the moment they go stale; stale rows say who regenerates
 * them. Invalid timestamps drop the suffix rather than render "Invalid Date". */
function freshnessSuffix(summary: ItemAiSummaryDto): string {
  if (!summary.fresh) return " · regenerates on next reader open";
  const generated = Date.parse(summary.generatedAt);
  if (Number.isNaN(generated)) return "";
  return ` · fresh until ${formatDateTime(
    new Date(generated + SUMMARY_MAX_AGE_MS).toISOString(),
  )}`;
}

function AiSummaryContent({ markdown }: { markdown: string }) {
  const blocks = parseAiSummaryMarkdown(markdown);
  if (blocks.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        The stored summary is empty.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {blocks.map((block, index) =>
        block.type === "paragraph" ? (
          <p key={index} className="text-sm leading-relaxed">
            {block.text}
          </p>
        ) : (
          <ul key={index} className="list-disc space-y-1 pl-5 text-sm">
            {block.items.map((text, itemIndex) => (
              <li key={itemIndex}>{text}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
```

Also import the type: add `ItemAiSummaryDto` to the existing `import type { ... } from "@shared/reads"`.

- [ ] **Step 4: Typecheck, lint, and unit tests**

Run: `npm run typecheck && npm run lint && npm run test`
Expected: no errors; all tests pass.

- [ ] **Step 5: Verify in the running app and capture screenshots**

Run these in order (first time only: `cp .env.example .dev.vars` if missing):

```bash
npm run db:migrate:local && npm run db:seed:local
npx wrangler d1 execute boring-signal --local --file=tests/e2e/signal-schema.sql
npx wrangler d1 execute boring-signal --local --command="
INSERT INTO item_counters (name, value) VALUES ('items_total', 4)
  ON CONFLICT(name) DO UPDATE SET value = 4;
INSERT INTO items (source, external_id, title, url, summary, author, score, first_seen_at) VALUES
  ('hackernews', 'ai-fresh', 'Freshly summarized item', 'https://example.com/ai-fresh', 'Feed-provided excerpt.', 'Ada', 42, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('hackernews', 'ai-stale', 'Stale summarized item', 'https://example.com/ai-stale', 'Feed-provided excerpt.', 'Grace', 21, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('hackernews', 'ai-none', 'Unsummarized item', 'https://example.com/ai-none', NULL, 'Linus', 7, strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('github', 'ai-fresh-dup', 'Same URL from another source', 'https://example.com/ai-fresh', 'Feed-provided excerpt.', NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
INSERT INTO item_summaries (url, summary_markdown, model, created_at) VALUES
  ('https://example.com/ai-fresh', 'The article introduces a faster way to summarize feeds.

- First key point from the article.
- Second key point with **emphasis**.
- Third key point.', '@cf/google/gemma-4-26b-a4b-it', strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ('https://example.com/ai-stale', 'An older summary kept from last week. This deliberately long paragraph exists to prove that wrapped prose fills the sheet without clipping or horizontal scroll, because real model output regularly runs to several sentences before the bullets begin and the sheet must stay readable at that length.

- A point that is now stale.', '@cf/meta/llama-3.2-3b-instruct', strftime('%Y-%m-%dT%H:%M:%fZ','now','-10 days'));
"
npm run build
npm run preview
```

Sign in at http://localhost:8788 using the dev one-time code from the server output (`"event":"otp_dev_code"`), then open `/items`. Use the `playwright-cli` skill to verify and capture:

1. Items table shows a green sparkle on the fresh and stale rows, none on the unsummarized row; the duplicate-URL row ("Same URL from another source") also shows the sparkle — save `test-results/ai-summary-items-table.png`.
2. Open the fresh item's sheet: "AI summary" section with `fresh` badge, TL;DR + bullets, meta line `gemma-4-26b · generated … · fresh until …` — save `test-results/ai-summary-fresh.png`.
3. Open the stale item: `stale` badge and "regenerates on next reader open"; the long paragraph wraps cleanly with no horizontal scroll — save `test-results/ai-summary-stale.png`.
4. Open the unsummarized item: only the muted empty-state line; "Feed summary" heading unchanged — save `test-results/ai-summary-none.png`.

Stop the preview server when done.

- [ ] **Step 6: Commit**

```bash
git add app/routes/items.tsx tests/e2e/signal-schema.sql
git commit -m "feat(items): show AI summaries in the items table and detail sheet"
```

---

### Task 4: System page — item_summaries table usage

**Files:**

- Modify: `functions/server/d1-system.ts`
- Test: `tests/system.spec.ts`

**Interfaces:**

- Consumes: nothing new.
- Produces: `getTableUsage` returns a fifth row `{ name: "item_summaries", count, estimatedBytes, countSource: "count" }` between `saved_articles` and `items`.

- [ ] **Step 1: Write the failing test changes in `tests/system.spec.ts`**

Extend `TableRows` and `fakeSignalDb`:

```ts
interface TableRows {
  feeds: { total: number; bytes: number };
  digests: { total: number; bytes: number };
  saved: { total: number; bytes: number };
  summaries: { total: number; bytes: number };
  items: { value: number };
}

// inside fakeSignalDb's first():
if (sql.includes("FROM item_summaries")) return rows.summaries;
```

Add `summaries: { total: 6, bytes: 5120 },` to the `rows` fixture and insert `{ name: "item_summaries", count: 6, estimatedBytes: 5120, countSource: "count" }` after the `saved_articles` expectation. In the "defaults missing counts and sizes to zero" expectation, add the same row with `count: 0, estimatedBytes: 0`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/system.spec.ts -t "getTableUsage"`
Expected: FAIL — the returned array lacks the `item_summaries` row.

- [ ] **Step 3: Implement in `functions/server/d1-system.ts`**

Add to the `Promise.all`:

```ts
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(LENGTH(url) + LENGTH(summary_markdown) + LENGTH(model)), 0) AS bytes
         FROM item_summaries`,
      )
      .first<CountBytesRow>(),
```

Destructure as `const [feeds, digests, saved, summaries, items]` and add the returned entry after `saved_articles`:

```ts
    {
      name: "item_summaries",
      count: summaries?.total ?? 0,
      estimatedBytes: summaries?.bytes ?? 0,
      countSource: "count",
    },
```

Update the file's header comment: column-length sums now also cover `item_summaries`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/system.spec.ts`
Expected: PASS.

- [ ] **Step 5: Check the System page in the preview app**

With `npm run preview` running, open `/system` and confirm the Tables card lists `item_summaries` with count 2 and a small payload estimate.

- [ ] **Step 6: Commit**

```bash
git add functions/server/d1-system.ts tests/system.spec.ts
git commit -m "feat(system): report item_summaries table usage"
```

---

### Task 5: Full verification, screenshots, and PR

**Files:** none (verification only).

- [ ] **Step 1: Run the full check suite**

```bash
npm run typecheck
npm run lint
npm run format:check
npm run test
```

Expected: all green, no diffs from Prettier.

- [ ] **Step 2: Re-verify the golden path end to end**

With `npm run preview` running: items table sparkle states, fresh sheet, stale sheet, empty state, System row. Confirm the screenshots from Task 3 still match the final build; re-capture any that changed.

- [ ] **Step 3: Push the branch and open the PR**

```bash
git push -u origin feat/ai-summary-items
gh pr create --title "feat(items): surface AI summaries in the admin" --body "$(cat <<'EOF'
## Summary

- Items read model joins boring-signal's `item_summaries` by URL and exposes a nullable `aiSummary` (markdown, model, generatedAt, fresh) computed against the 7-day window.
- Item detail sheet gains an "AI summary" section — fresh/stale badge, TL;DR + bullets rendered as plain text, model and generation date; the RSS excerpt is renamed "Feed summary".
- Items table marks summarized rows with a fresh (green) or stale (amber) sparkle.
- System page reports `item_summaries` row count and payload estimate.
- Local e2e sandbox gains `items` / `item_summaries` fixtures.

Read-only over the existing `DB_SIGNAL` binding; no new endpoints, bindings, or dependencies. Spec: `docs/superpowers/specs/2026-12-13-ai-summary-items-design.md`.

## Test plan

- [x] `npm run typecheck` / `npm run lint` / `npm run format:check` / `npm run test`
- [x] Manual preview against seeded fresh, stale, and missing summaries
- [x] Screenshots: items table markers, fresh sheet, stale sheet, empty state

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

Deploy order: admin only — boring-signal needs no change; the admin reads `item_summaries` directly.

- [ ] **Step 4: Send the screenshots with the PR link**

Attach `test-results/ai-summary-*.png` to the final message for review. Use the `finishing-a-development-branch` skill for the merge decision.

---

## Self-review notes

- Spec coverage: DTO/read layer → Task 1; sheet + table marker → Task 3; System row → Task 4; tests/manual verification → Tasks 1–5; "what's left to the builder" (copy, colors, renderer edge cases) → Tasks 2–3 exact values.
- Deviation from spec, deliberate: `SUMMARY_MAX_AGE_MS` lives in `shared/reads.ts` (not `d1-read.ts`) because the SPA also needs it for the "fresh until" date; the spec's "duplicated with a comment" intent is preserved with one copy in this repo.
- Types/names consistent: `ItemAiSummaryDto`, `aiSummary`, `isSummaryFresh`, `parseAiSummaryMarkdown`, `AiSummaryBlock`, `SUMMARY_MAX_AGE_MS` used identically across tasks.
