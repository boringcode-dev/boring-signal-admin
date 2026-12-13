import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Newspaper,
  Sparkles,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";

import { SUMMARY_MAX_AGE_MS } from "@shared/reads";
import type {
  DashboardSummary,
  ItemAiSummaryDto,
  ItemDto,
  ItemPage,
  ItemSort,
  SourceHealthDto,
  TrendsDto,
} from "@shared/reads";

import { ArticlePreview } from "@/components/article-preview";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageHeader } from "@/components/page-header";
import {
  BarBreakdown,
  QuickStats,
  QuickStatsSkeleton,
  ReportCard,
  SparkBars,
} from "@/components/quick-stats";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { parseAiSummaryMarkdown } from "@/lib/ai-summary";
import { apiFetch } from "@/lib/api";
import { formatDateTime, safeExternalUrl } from "@/lib/format";

const PAGE_SIZE = 25;

interface FilterDraft {
  q: string;
  source: string;
  from: string;
  to: string;
  sort: ItemSort;
}

export function meta() {
  return [{ title: "Items · signal. Admin" }];
}

/** Unknown or missing sort values fall back to the default browse order. */
function readSort(value: string | null): ItemSort {
  return value === "score" ? "score" : "recency";
}

/** Offsets are only ever rendered as non-negative page steps. */
function readOffset(value: string | null): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export default function Items() {
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q")?.trim() ?? "";
  const source = searchParams.get("source")?.trim() ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const sort = readSort(searchParams.get("sort"));
  const offset = readOffset(searchParams.get("offset"));

  const sources = useQuery({
    queryKey: ["sources"],
    queryFn: () => apiFetch<SourceHealthDto[]>("/sources"),
  });

  const summary = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiFetch<DashboardSummary>("/dashboard"),
  });

  const trends = useQuery({
    queryKey: ["trends", 30],
    queryFn: () => apiFetch<TrendsDto>("/trends?days=30"),
  });

  const items = useQuery({
    queryKey: ["items", q, source, from, to, sort, offset],
    queryFn: () => {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(offset),
        sort,
      });
      if (q) params.set("q", q);
      if (source) params.set("source", source);
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      return apiFetch<ItemPage>(`/items?${params.toString()}`);
    },
  });

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const data = items.data;
  const selected = data?.items.find((item) => item.id === selectedId) ?? null;
  const busy = items.isFetching;

  function applyFilters(next: FilterDraft) {
    const params = new URLSearchParams();
    if (next.q) params.set("q", next.q);
    if (next.source) params.set("source", next.source);
    if (next.from) params.set("from", next.from);
    if (next.to) params.set("to", next.to);
    if (next.sort !== "recency") params.set("sort", next.sort);
    setSearchParams(params);
  }

  function setPage(nextOffset: number) {
    const params = new URLSearchParams(searchParams);
    if (nextOffset > 0) params.set("offset", String(nextOffset));
    else params.delete("offset");
    setSearchParams(params);
  }

  function exportHref(format: "csv" | "json"): string {
    const params = new URLSearchParams({ format });
    if (source) params.set("source", source);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return `/api/items/export?${params.toString()}`;
  }

  const filterKey = [q, source, from, to, sort].join("|");
  const sourceLabels = new Map(
    (sources.data ?? []).map((entry) => [entry.source, entry.label]),
  );
  const labelFor = (key: string) => sourceLabels.get(key) ?? key;
  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const firstOnPage = data && data.items.length > 0 ? offset + 1 : 0;
  const lastOnPage = offset + (data?.items.length ?? 0);
  const filtered = hasFilters({ q, source, from, to });

  function clearFilters() {
    setSearchParams({});
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Items"
        description="Browse and search the stored feed items. Click a row for details."
        actions={
          <>
            <a
              href={exportHref("csv")}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Download className="size-4" aria-hidden />
              Export CSV
            </a>
            <a
              href={exportHref("json")}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Download className="size-4" aria-hidden />
              Export JSON
            </a>
          </>
        }
      />

      {items.isPending ? (
        <QuickStatsSkeleton />
      ) : (
        <QuickStats
          stats={[
            {
              label: "Stored items",
              value: summary.data?.itemsTotal.toLocaleString() ?? "—",
              hint:
                summary.data != null
                  ? `${summary.data.feedsEnabled} feeds enabled`
                  : "summary unavailable",
            },
            {
              label: "Sources",
              value: sources.data?.length ?? "—",
              hint: "built-in and custom",
            },
            {
              label: "On this page",
              value: data?.items.length ?? 0,
              hint: filtered
                ? `matching filters · page ${page}`
                : `page ${page}`,
            },
            {
              label: "Ingested (30 days)",
              value: trends.data?.itemsTotal.toLocaleString() ?? "—",
              hint: trends.data
                ? `${trends.data.sources.length} contributing sources`
                : "trends unavailable",
            },
          ]}
        />
      )}

      <ReportCard
        id="items-ingestion"
        title="Quick report"
        description="Ingestion across the last 30 days. The table below applies its own filters."
      >
        <div className="space-y-6">
          <BarBreakdown
            title="Items by source (30 days)"
            items={(trends.data?.sources ?? []).map((source) => ({
              label: source.label,
              value: source.total,
            }))}
            emptyLabel="No items in this window."
            limit={10}
            columns={2}
          />
          <SparkBars
            title="Items per day (30 days)"
            points={(trends.data?.daily ?? []).map((day) => ({
              label: day.date,
              value: day.total,
            }))}
            summary={`${trends.data?.itemsTotal.toLocaleString() ?? 0} items ingested over ${trends.data?.days ?? 30} days`}
          />
        </div>
      </ReportCard>

      <div className="rounded-xl border bg-card p-4 shadow-sm">
        <ItemsFilterForm
          key={filterKey}
          initial={{ q, source, from, to, sort }}
          sources={sources.data ?? []}
          sourcesError={sources.isError}
          busy={busy}
          onApply={applyFilters}
        />
      </div>

      <Card>
        <CardContent className="pt-6">
          {items.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : items.isError ? (
            <ErrorState
              message={`Could not load items: ${items.error.message}`}
              onRetry={() => void items.refetch()}
            />
          ) : data && data.items.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead className="text-right">Score</TableHead>
                  <TableHead>Published</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    sourceLabel={labelFor(item.source)}
                    onOpen={() => setSelectedId(item.id)}
                  />
                ))}
              </TableBody>
            </Table>
          ) : (
            <EmptyState
              icon={Newspaper}
              title={filtered ? "No items match these filters" : "No items yet"}
              description={
                filtered
                  ? "Try widening the search or clearing the date range."
                  : "Items appear here after the first source refresh."
              }
              action={
                filtered ? (
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : null
              }
            />
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {data && data.items.length > 0
            ? `Showing ${firstOnPage}–${lastOnPage} · page ${page}`
            : null}
        </p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(Math.max(0, offset - PAGE_SIZE))}
            disabled={offset === 0 || busy}
          >
            <ChevronLeft className="size-4" aria-hidden />
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage(offset + PAGE_SIZE)}
            disabled={!data?.hasMore || busy}
          >
            Next
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
      </div>

      <Sheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        title={selected?.title ?? ""}
        description={selected ? labelFor(selected.source) : undefined}
      >
        {selected ? (
          <ItemDetails
            item={selected}
            sourceLabel={labelFor(selected.source)}
          />
        ) : null}
      </Sheet>
    </div>
  );
}

function hasFilters(filters: {
  q: string;
  source: string;
  from: string;
  to: string;
}): boolean {
  return Boolean(filters.q || filters.source || filters.from || filters.to);
}

function ItemsFilterForm({
  initial,
  sources,
  sourcesError,
  busy,
  onApply,
}: {
  initial: FilterDraft;
  sources: SourceHealthDto[];
  sourcesError: boolean;
  busy: boolean;
  onApply: (draft: FilterDraft) => void;
}) {
  const [q, setQ] = useState(initial.q);
  const [source, setSource] = useState(initial.source);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [sort, setSort] = useState<ItemSort>(initial.sort);

  const selectedMissing =
    source !== "" && !sources.some((entry) => entry.source === source);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onApply({ q: q.trim(), source, from, to, sort });
  }

  function onReset() {
    setQ("");
    setSource("");
    setFrom("");
    setTo("");
    setSort("recency");
    onApply({ q: "", source: "", from: "", to: "", sort: "recency" });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6 xl:items-end">
        <div className="space-y-1.5 xl:col-span-2">
          <Label htmlFor="item-search">Search</Label>
          <Input
            id="item-search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search titles, summaries, authors, URLs"
            maxLength={200}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="item-source">Source</Label>
          <Select
            id="item-source"
            value={source}
            onChange={(event) => setSource(event.target.value)}
          >
            <option value="">All sources</option>
            {selectedMissing ? <option value={source}>{source}</option> : null}
            {sources.map((entry) => (
              <option key={entry.source} value={entry.source}>
                {entry.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="item-from">From</Label>
          <Input
            id="item-from"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(event) => setFrom(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="item-to">To</Label>
          <Input
            id="item-to"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="item-sort">Sort</Label>
          <Select
            id="item-sort"
            value={sort}
            onChange={(event) => setSort(readSort(event.target.value))}
          >
            <option value="recency">Newest first</option>
            <option value="score">Highest score</option>
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy}>
          Apply
        </Button>
        <Button type="button" variant="ghost" onClick={onReset} disabled={busy}>
          Reset
        </Button>
        {sourcesError ? (
          <p className="text-xs text-destructive" role="status">
            Could not load the source list; the selected source still filters.
          </p>
        ) : null}
      </div>
    </form>
  );
}

function ItemRow({
  item,
  sourceLabel,
  onOpen,
}: {
  item: ItemDto;
  sourceLabel: string;
  onOpen: () => void;
}) {
  const href = safeExternalUrl(item.url);
  return (
    <TableRow
      tabIndex={0}
      role="button"
      aria-label={`View details for ${item.title}`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <TableCell className="max-w-xl">
        {item.aiSummary ? (
          <span
            role="img"
            aria-label={
              item.aiSummary.fresh ? "AI summary — fresh" : "AI summary — stale"
            }
            title={
              item.aiSummary.fresh ? "AI summary — fresh" : "AI summary — stale"
            }
            className={
              item.aiSummary.fresh
                ? "mr-1.5 inline-flex align-text-bottom text-[var(--success)]"
                : "mr-1.5 inline-flex align-text-bottom text-[var(--warning)]"
            }
          >
            <Sparkles className="size-3.5" aria-hidden />
          </span>
        ) : null}
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="font-medium hover:underline"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {item.title}
          </a>
        ) : (
          <span className="font-medium">{item.title}</span>
        )}
      </TableCell>
      <TableCell className="text-muted-foreground">
        <span title={item.source}>{sourceLabel}</span>
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {item.score ?? "—"}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {formatDateTime(item.publishedAt ?? item.firstSeenAt)}
      </TableCell>
    </TableRow>
  );
}

function ItemDetails({
  item,
  sourceLabel,
}: {
  item: ItemDto;
  sourceLabel: string;
}) {
  const original = safeExternalUrl(item.url);
  const comments = safeExternalUrl(item.commentsUrl);

  return (
    <div className="space-y-6">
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
            No AI summary yet — readers generate one on demand from the preview
            panel.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">Feed summary</h3>
        {item.summary ? (
          <p className="whitespace-pre-line text-sm leading-relaxed">
            {item.summary}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            No summary is stored for this item.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">Article preview</h3>
        <ArticlePreview itemId={item.id} />
      </div>

      <dl className="grid grid-cols-3 gap-x-4 gap-y-3 text-sm">
        <dt className="text-muted-foreground">Author</dt>
        <dd className="col-span-2 break-words">{item.author ?? "—"}</dd>

        <dt className="text-muted-foreground">Source</dt>
        <dd className="col-span-2 flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{sourceLabel}</Badge>
          {sourceLabel !== item.source ? (
            <span className="font-mono text-xs text-muted-foreground">
              {item.source}
            </span>
          ) : null}
        </dd>

        <dt className="text-muted-foreground">Score</dt>
        <dd className="col-span-2 tabular-nums">{item.score ?? "—"}</dd>

        <dt className="text-muted-foreground">Source rank</dt>
        <dd className="col-span-2 tabular-nums">{item.sourceRank ?? "—"}</dd>

        <dt className="text-muted-foreground">First seen</dt>
        <dd className="col-span-2">{formatDateTime(item.firstSeenAt)}</dd>

        <dt className="text-muted-foreground">Published</dt>
        <dd className="col-span-2">{formatDateTime(item.publishedAt)}</dd>
      </dl>

      <div className="flex flex-wrap gap-2">
        {original ? (
          <a
            href={original}
            target="_blank"
            rel="noreferrer noopener"
            className={buttonVariants({ size: "sm" })}
          >
            Open original
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">
            Original link is not a safe external URL.
          </span>
        )}
        {comments ? (
          <a
            href={comments}
            target="_blank"
            rel="noreferrer noopener"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            View comments
          </a>
        ) : null}
      </div>
    </div>
  );
}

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
