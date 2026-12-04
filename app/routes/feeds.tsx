import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Download,
  FlaskConical,
  Loader2,
  Pencil,
  Plus,
  Upload,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { MAX_FEEDS_PER_INSTANCE, type BulkFeedAction } from "@shared/contracts";
import type {
  AddFeedResponse,
  BulkFeedResponse,
  FeedDto,
  FeedListResponse,
  FeedPreviewResponse,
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
  const [preview, setPreview] = useState<FeedPreviewResponse | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  function invalidateFeeds() {
    return queryClient.invalidateQueries({ queryKey: ["feeds"] });
  }

  async function refreshFeeds() {
    setSelected(new Set());
    await invalidateFeeds();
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
      setPreview(null);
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

  const testFeed = useMutation({
    mutationFn: (feedUrl: string) =>
      apiFetch<FeedPreviewResponse>("/feeds/test", {
        method: "POST",
        body: JSON.stringify({ url: feedUrl }),
      }),
    onSuccess: (result) => setPreview(result),
    onError: (error) => {
      setPreview(null);
      toast.error(errorMessage(error, "Could not test that feed URL."));
    },
  });

  const editFeed = useMutation({
    mutationFn: (change: {
      id: number;
      changes: { title?: string; url?: string };
    }) =>
      apiFetch<FeedDto>(`/feeds/${change.id}`, {
        method: "PATCH",
        body: JSON.stringify(change.changes),
      }),
    onSuccess: async () => {
      toast.success("Feed updated");
      await invalidateFeeds();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        toast.error("Another feed already uses that URL.");
        return;
      }
      if (error instanceof ApiError && error.status === 400) {
        toast.error(error.detail ?? "That feed URL is not valid.");
        return;
      }
      toast.error(errorMessage(error, "Could not update the feed."));
    },
  });

  function saveFeed(
    feedId: number,
    changes: { title?: string; url?: string },
    onSaved: () => void,
  ) {
    editFeed.mutate({ id: feedId, changes }, { onSuccess: onSaved });
  }

  const bulkAction = useMutation({
    mutationFn: (action: { action: BulkFeedAction; ids: number[] }) =>
      apiFetch<BulkFeedResponse>("/feeds/bulk", {
        method: "POST",
        body: JSON.stringify(action),
      }),
    onSuccess: async (result) => {
      const skipped = result.results.filter(
        (entry) => entry.outcome === "missing" || entry.outcome === "busy",
      ).length;
      const done = result.results.length - skipped;
      toast.success(
        `Updated ${done} feed${done === 1 ? "" : "s"}${
          skipped > 0 ? `; ${skipped} skipped` : ""
        }`,
      );
      await refreshFeeds();
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not apply the bulk action.")),
  });

  function runBulk(action: BulkFeedAction) {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (
      action === "delete" &&
      !window.confirm(
        `Delete ${ids.length} feed${ids.length === 1 ? "" : "s"} and their items?`,
      )
    ) {
      return;
    }
    bulkAction.mutate({ action, ids });
  }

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

  function onTestFeed() {
    testFeed.mutate(url.trim());
  }

  function toggleSelected(id: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const allSelected =
    feeds.length > 0 && feeds.every((feed) => selected.has(feed.id));

  function toggleAllSelected() {
    setSelected(
      allSelected ? new Set() : new Set(feeds.map((feed) => feed.id)),
    );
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
                onChange={(event) => {
                  setUrl(event.target.value);
                  setPreview(null);
                }}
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
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={onTestFeed}
                disabled={atCap || testFeed.isPending || url.trim() === ""}
              >
                {testFeed.isPending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <FlaskConical className="size-4" aria-hidden />
                )}
                Test
              </Button>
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
            </div>
          </form>
          {preview ? (
            <p
              className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
              role="status"
            >
              <Badge variant="secondary">{preview.format.toUpperCase()}</Badge>
              <span className="font-medium text-foreground">
                {preview.title}
              </span>
              <span>
                {preview.itemCount} item
                {preview.itemCount === 1 ? "" : "s"}
              </span>
            </p>
          ) : null}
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
            <div className="space-y-3">
              {selected.size > 0 ? (
                <div
                  className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2"
                  role="region"
                  aria-label="Bulk actions"
                >
                  <span className="text-sm text-muted-foreground">
                    {selected.size} selected
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={bulkAction.isPending}
                    onClick={() => runBulk("enable")}
                  >
                    Enable
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={bulkAction.isPending}
                    onClick={() => runBulk("pause")}
                  >
                    Pause
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={bulkAction.isPending}
                    onClick={() => runBulk("delete")}
                  >
                    Delete
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={bulkAction.isPending}
                    onClick={() => setSelected(new Set())}
                  >
                    Clear
                  </Button>
                </div>
              ) : null}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <input
                        type="checkbox"
                        aria-label="Select all feeds"
                        checked={allSelected}
                        onChange={toggleAllSelected}
                        className="size-4 cursor-pointer rounded border-input"
                      />
                    </TableHead>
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
                        colSpan={7}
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
                        selected={selected.has(feed.id)}
                        confirming={confirmingId === feed.id}
                        busy={toggleFeed.isPending || deleteFeed.isPending}
                        saving={editFeed.isPending}
                        onSelect={() => toggleSelected(feed.id)}
                        onToggle={() => toggleFeed.mutate(feed)}
                        onConfirm={() => setConfirmingId(feed.id)}
                        onCancel={() => setConfirmingId(null)}
                        onDelete={() => deleteFeed.mutate(feed.id)}
                        onSave={(changes, onSaved) =>
                          saveFeed(feed.id, changes, onSaved)
                        }
                      />
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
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
  selected,
  confirming,
  busy,
  saving,
  onSelect,
  onToggle,
  onConfirm,
  onCancel,
  onDelete,
  onSave,
}: {
  feed: FeedDto;
  selected: boolean;
  confirming: boolean;
  busy: boolean;
  saving: boolean;
  onSelect: () => void;
  onToggle: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onSave: (
    changes: { title?: string; url?: string },
    onSaved: () => void,
  ) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(feed.title);
  const [draftUrl, setDraftUrl] = useState(feed.url);

  function startEditing() {
    setDraftTitle(feed.title);
    setDraftUrl(feed.url);
    setEditing(true);
  }

  function save() {
    const nextTitle = draftTitle.trim();
    const nextUrl = draftUrl.trim();
    const changes: { title?: string; url?: string } = {};
    if (nextTitle !== feed.title) changes.title = nextTitle;
    if (nextUrl !== feed.url) changes.url = nextUrl;
    if (changes.title === undefined && changes.url === undefined) {
      setEditing(false);
      return;
    }
    onSave(changes, () => setEditing(false));
  }

  return (
    <TableRow data-state={selected ? "selected" : undefined}>
      <TableCell>
        <input
          type="checkbox"
          aria-label={`Select ${feed.title}`}
          checked={selected}
          onChange={onSelect}
          className="size-4 cursor-pointer rounded border-input"
        />
      </TableCell>
      <TableCell className="font-medium">
        {editing ? (
          <Input
            aria-label="Feed title"
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
            disabled={saving}
          />
        ) : (
          feed.title
        )}
      </TableCell>
      <TableCell className="max-w-72">
        {editing ? (
          <Input
            aria-label="Feed URL"
            type="url"
            value={draftUrl}
            onChange={(event) => setDraftUrl(event.target.value)}
            disabled={saving}
          />
        ) : (
          <a
            href={feed.url}
            target="_blank"
            rel="noreferrer noopener"
            className="break-all underline underline-offset-2"
          >
            {feed.url}
          </a>
        )}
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
          {editing ? (
            <>
              <Button
                size="sm"
                onClick={save}
                disabled={saving || draftUrl.trim() === ""}
              >
                {saving ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Check className="size-4" aria-hidden />
                )}
                Save
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEditing(false)}
                disabled={saving}
              >
                <X className="size-4" aria-hidden />
                Cancel
              </Button>
            </>
          ) : confirming ? (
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
                onClick={startEditing}
                disabled={busy}
              >
                <Pencil className="size-4" aria-hidden />
                Edit
              </Button>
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
