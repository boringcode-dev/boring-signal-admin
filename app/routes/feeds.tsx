import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Plus, Upload } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { MAX_FEEDS_PER_INSTANCE } from "@shared/contracts";
import type {
  AddFeedResponse,
  FeedDto,
  FeedListResponse,
  OpmlImportResponse,
} from "@shared/feeds";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { ApiError, apiFetch } from "@/lib/api";

export function meta() {
  return [{ title: "Feeds · Boring Signal Admin" }];
}

export default function Feeds() {
  const queryClient = useQueryClient();
  const feedsQuery = useQuery({
    queryKey: ["feeds"],
    queryFn: () => apiFetch<FeedListResponse>("/feeds"),
  });

  const feeds = feedsQuery.data?.feeds ?? [];
  const cap = feedsQuery.data?.cap ?? MAX_FEEDS_PER_INSTANCE;
  const atCap = feeds.length >= cap;

  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [opml, setOpml] = useState("");
  const [importResult, setImportResult] = useState<OpmlImportResponse | null>(
    null,
  );
  const [confirmingId, setConfirmingId] = useState<number | null>(null);

  function invalidateFeeds() {
    return queryClient.invalidateQueries({ queryKey: ["feeds"] });
  }

  const addFeed = useMutation({
    mutationFn: () =>
      apiFetch<AddFeedResponse>("/feeds", {
        method: "POST",
        body: JSON.stringify({
          url,
          ...(title.trim() ? { title: title.trim() } : {}),
        }),
      }),
    onSuccess: async () => {
      setUrl("");
      setTitle("");
      toast.success("Feed added");
      await invalidateFeeds();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        toast.error("Feed limit reached. Remove a feed before adding another.");
        return;
      }
      if (error instanceof ApiError && error.status === 400) {
        toast.error(error.detail ?? "That feed URL is not valid.");
        return;
      }
      toast.error("Could not add the feed.");
    },
  });

  const toggleFeed = useMutation({
    mutationFn: (feed: FeedDto) =>
      apiFetch<FeedDto>(`/feeds/${feed.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !feed.enabled }),
      }),
    onSuccess: async (feed) => {
      toast.success(feed.enabled ? "Feed enabled" : "Feed paused");
      await invalidateFeeds();
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not update the feed.")),
  });

  const deleteFeed = useMutation({
    mutationFn: (id: number) =>
      apiFetch<void>(`/feeds/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setConfirmingId(null);
      toast.success("Feed removed");
      await invalidateFeeds();
    },
    onError: (error) => {
      setConfirmingId(null);
      if (error instanceof ApiError && error.status === 409) {
        toast.error(
          "A refresh is in progress for this feed. Try again in a moment.",
        );
        return;
      }
      toast.error(errorMessage(error, "Could not remove the feed."));
    },
  });

  const importOpml = useMutation({
    mutationFn: () =>
      apiFetch<OpmlImportResponse>("/feeds/opml", {
        method: "POST",
        body: JSON.stringify({ xml: opml }),
      }),
    onSuccess: async (result) => {
      setImportResult(result);
      setOpml("");
      toast.success(
        `Imported ${result.added} feed${result.added === 1 ? "" : "s"}`,
      );
      await invalidateFeeds();
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not import the OPML file.")),
  });

  function onSubmitAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    addFeed.mutate();
  }

  function onSubmitImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    importOpml.mutate();
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Feeds</h1>
          <p className="text-sm text-muted-foreground">
            Add, pause, and remove the sources boring-signal refreshes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="/api/feeds/export"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <Download className="size-4" aria-hidden />
            Export OPML
          </a>
          <Badge variant={atCap ? "warning" : "secondary"}>
            {feeds.length} / {cap} feeds
          </Badge>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add a feed</CardTitle>
          <CardDescription>
            An RSS or Atom URL. The first refresh is queued immediately.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={onSubmitAdd}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="flex-1 space-y-2">
              <Label htmlFor="feed-url">Feed URL</Label>
              <Input
                id="feed-url"
                type="url"
                required
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://example.com/feed.xml"
                disabled={atCap || addFeed.isPending}
              />
            </div>
            <div className="space-y-2 sm:w-56">
              <Label htmlFor="feed-title">Title (optional)</Label>
              <Input
                id="feed-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Example Blog"
                disabled={atCap || addFeed.isPending}
              />
            </div>
            <Button
              type="submit"
              disabled={atCap || addFeed.isPending || url.trim() === ""}
            >
              {addFeed.isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Plus className="size-4" aria-hidden />
              )}
              Add feed
            </Button>
          </form>
          {atCap ? (
            <p className="mt-3 text-sm text-muted-foreground" role="status">
              The {cap}-feed limit is reached. Remove a feed to add another.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Configured feeds</CardTitle>
          <CardDescription>
            Pausing a feed stops its refresh; removing it deletes its items.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {feedsQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : feedsQuery.isError ? (
            <p className="text-sm text-destructive" role="alert">
              Could not load feeds: {feedsQuery.error.message}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead>URL</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last fetched</TableHead>
                  <TableHead>Last error</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {feeds.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-8 text-center text-muted-foreground"
                    >
                      No feeds yet. Add one above or import an OPML file.
                    </TableCell>
                  </TableRow>
                ) : (
                  feeds.map((feed) => (
                    <FeedRow
                      key={feed.id}
                      feed={feed}
                      confirming={confirmingId === feed.id}
                      busy={toggleFeed.isPending || deleteFeed.isPending}
                      onToggle={() => toggleFeed.mutate(feed)}
                      onConfirm={() => setConfirmingId(feed.id)}
                      onCancel={() => setConfirmingId(null)}
                      onDelete={() => deleteFeed.mutate(feed.id)}
                    />
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Import OPML</CardTitle>
          <CardDescription>
            Paste an OPML document to add every feed it contains. Duplicates and
            feeds past the cap are skipped.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmitImport} className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="opml">OPML</Label>
              <textarea
                id="opml"
                rows={6}
                value={opml}
                onChange={(event) => setOpml(event.target.value)}
                placeholder={'<?xml version="1.0"?><opml version="2.0">…'}
                disabled={atCap || importOpml.isPending}
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                disabled={atCap || importOpml.isPending || opml.trim() === ""}
              >
                {importOpml.isPending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Upload className="size-4" aria-hidden />
                )}
                Import OPML
              </Button>
              {importResult ? (
                <p className="text-sm text-muted-foreground" role="status">
                  Added {importResult.added}, duplicates{" "}
                  {importResult.duplicates}, skipped {importResult.skipped}.
                </p>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function FeedRow({
  feed,
  confirming,
  busy,
  onToggle,
  onConfirm,
  onCancel,
  onDelete,
}: {
  feed: FeedDto;
  confirming: boolean;
  busy: boolean;
  onToggle: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  return (
    <TableRow>
      <TableCell className="font-medium">{feed.title}</TableCell>
      <TableCell className="max-w-72">
        <a
          href={feed.url}
          target="_blank"
          rel="noreferrer noopener"
          className="break-all underline underline-offset-2"
        >
          {feed.url}
        </a>
      </TableCell>
      <TableCell>
        <Badge variant={feed.enabled ? "success" : "secondary"}>
          {feed.enabled ? "Enabled" : "Paused"}
        </Badge>
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {formatTimestamp(feed.lastFetchedAt)}
      </TableCell>
      <TableCell className="max-w-56">
        {feed.lastError ? (
          <span className="text-destructive" title={feed.lastError}>
            {truncate(feed.lastError, 60)}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-2">
          {confirming ? (
            <>
              <Button size="sm" variant="destructive" onClick={onDelete}>
                Confirm
              </Button>
              <Button size="sm" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={onToggle}
                disabled={busy}
              >
                {feed.enabled ? "Pause" : "Enable"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={onConfirm}
                disabled={busy}
              >
                Delete
              </Button>
            </>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

function formatTimestamp(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function errorMessage(error: Error, fallback: string): string {
  return error instanceof ApiError && error.detail ? error.detail : fallback;
}
