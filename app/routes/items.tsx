import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState, type FormEvent } from "react";

import type { ItemPage } from "@shared/reads";

import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiFetch } from "@/lib/api";
import { formatDateTime, safeExternalUrl } from "@/lib/format";

const PAGE_SIZE = 25;

export function meta() {
  return [{ title: "Items · Boring Signal Admin" }];
}

export default function Items() {
  const [searchDraft, setSearchDraft] = useState("");
  const [sourceDraft, setSourceDraft] = useState("");
  const [filters, setFilters] = useState({ q: "", source: "" });
  const [offset, setOffset] = useState(0);

  const items = useQuery({
    queryKey: ["items", filters.q, filters.source, offset],
    queryFn: () => {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(offset),
      });
      if (filters.q) params.set("q", filters.q);
      if (filters.source) params.set("source", filters.source);
      return apiFetch<ItemPage>(`/items?${params.toString()}`);
    },
  });

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFilters({ q: searchDraft.trim(), source: sourceDraft.trim() });
    setOffset(0);
  }

  function exportHref(format: "csv" | "json"): string {
    const params = new URLSearchParams({ format });
    if (filters.source) params.set("source", filters.source);
    return `/api/items/export?${params.toString()}`;
  }

  const data = items.data;
  const busy = items.isFetching;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Items</h1>
          <p className="text-sm text-muted-foreground">
            Browse and search the stored feed items.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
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
        </div>
      </div>

      <Card>
        <CardContent className="pt-6">
          <form
            onSubmit={applyFilters}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="item-search">Search</Label>
              <Input
                id="item-search"
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder="Search titles, summaries, authors, URLs"
                maxLength={200}
              />
            </div>
            <div className="space-y-1.5 sm:w-56">
              <Label htmlFor="item-source">Source</Label>
              <Input
                id="item-source"
                value={sourceDraft}
                onChange={(event) => setSourceDraft(event.target.value)}
                placeholder="hackernews or feed:3"
                maxLength={120}
              />
            </div>
            <Button type="submit" disabled={busy}>
              Apply
            </Button>
          </form>
        </CardContent>
      </Card>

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
            <p className="text-sm text-destructive" role="alert">
              Could not load items: {items.error.message}
            </p>
          ) : data && data.items.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Published</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => {
                  const href = safeExternalUrl(item.url);
                  return (
                    <TableRow key={item.id}>
                      <TableCell className="max-w-xl">
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="font-medium hover:underline"
                          >
                            {item.title}
                          </a>
                        ) : (
                          <span className="font-medium">{item.title}</span>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {item.source}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {formatDateTime(item.publishedAt ?? item.firstSeenAt)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">
              {filters.q || filters.source
                ? "No items match these filters."
                : "No items have been stored yet."}
            </p>
          )}
        </CardContent>
      </Card>

      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {data
            ? `${data.items.length} item${data.items.length === 1 ? "" : "s"} from offset ${offset}`
            : null}
        </p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            disabled={offset === 0 || busy}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setOffset(offset + PAGE_SIZE)}
            disabled={!data?.hasMore || busy}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}
