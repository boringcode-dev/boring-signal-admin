import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FlaskConical,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import {
  MAX_FEEDS_PER_INSTANCE,
  type BulkFeedAction,
  type FeedMoveDirection,
} from "@shared/contracts";
import {
  BUILTIN_SOURCES,
  feedSourceKey,
  type CategoryDto,
  type CategoryListResponse,
} from "@shared/categories";
import type {
  AddFeedResponse,
  BulkFeedResponse,
  FeedDto,
  FeedListResponse,
  FeedPreviewResponse,
  OpmlImportResponse,
} from "@shared/feeds";
import type { SourceHealthDto } from "@shared/reads";

import { ErrorState } from "@/components/error-state";
import { PageHeader } from "@/components/page-header";
import {
  BarBreakdown,
  QuickStats,
  QuickStatsSkeleton,
} from "@/components/quick-stats";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MultiSelect } from "@/components/ui/multi-select";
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
import { ApiError, apiFetch } from "@/lib/api";
import { cn } from "@/lib/utils";

export function meta() {
  return [{ title: "Feeds · signal. Admin" }];
}

export default function Feeds() {
  const queryClient = useQueryClient();
  const feedsQuery = useQuery({
    queryKey: ["feeds"],
    queryFn: () => apiFetch<FeedListResponse>("/feeds"),
  });

  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => apiFetch<CategoryListResponse>("/categories"),
  });

  const sourcesQuery = useQuery({
    queryKey: ["sources"],
    queryFn: () => apiFetch<SourceHealthDto[]>("/sources"),
  });

  const feeds = feedsQuery.data?.feeds ?? [];
  const categories = categoriesQuery.data?.categories ?? [];
  const sourceHealth = new Map(
    (sourcesQuery.data ?? []).map((entry) => [entry.source, entry]),
  );
  const cap = feedsQuery.data?.cap ?? MAX_FEEDS_PER_INSTANCE;
  const atCap = feeds.length >= cap;

  function categoryIdsFor(source: string): number[] {
    return categories
      .filter((category) => category.sources.includes(source))
      .map((category) => category.id);
  }

  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<"one" | "opml">("one");
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [opml, setOpml] = useState("");
  const [importResult, setImportResult] = useState<OpmlImportResponse | null>(
    null,
  );
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [bulkConfirm, setBulkConfirm] = useState(false);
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
      setFormOpen(false);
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

  const assignCategories = useMutation({
    mutationFn: (change: { source: string; categoryIds: number[] }) =>
      apiFetch<void>("/source-categories", {
        method: "PUT",
        body: JSON.stringify(change),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["categories"] });
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not update categories.")),
  });

  async function saveFeed(
    feedId: number,
    changes: { title?: string; url?: string },
    categoryIds: number[] | null,
    onSaved: () => void,
  ) {
    const hasFieldChanges =
      changes.title !== undefined || changes.url !== undefined;
    try {
      if (hasFieldChanges) {
        await editFeed.mutateAsync({ id: feedId, changes });
      }
      if (categoryIds) {
        await assignCategories.mutateAsync({
          source: feedSourceKey(feedId),
          categoryIds,
        });
        if (!hasFieldChanges) toast.success("Categories updated");
      }
      onSaved();
    } catch {
      // The mutations' onError handlers surface the problem.
    }
  }

  async function saveBuiltinCategories(
    source: string,
    categoryIds: number[],
    onSaved: () => void,
  ) {
    try {
      await assignCategories.mutateAsync({ source, categoryIds });
      toast.success("Categories updated");
      onSaved();
    } catch {
      // The mutation's onError handler surfaces the problem.
    }
  }

  const bulkAction = useMutation({
    mutationFn: (action: { action: BulkFeedAction; ids: number[] }) =>
      apiFetch<BulkFeedResponse>("/feeds/bulk", {
        method: "POST",
        body: JSON.stringify(action),
      }),
    onSuccess: async (result) => {
      setBulkConfirm(false);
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
    if (action === "delete") {
      setBulkConfirm(true);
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

  const moveFeed = useMutation({
    mutationFn: (move: { id: number; direction: FeedMoveDirection }) =>
      apiFetch<FeedListResponse>(`/feeds/${move.id}/move`, {
        method: "POST",
        body: JSON.stringify({ direction: move.direction }),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData(["feeds"], result);
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not reorder the feed.")),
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

  function toggleSelected(id: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const enabledCount = feeds.filter((feed) => feed.enabled).length;
  const pausedCount = feeds.length - enabledCount;
  const categoryAssignments = categories.reduce(
    (total, category) => total + category.sources.length,
    0,
  );

  const allSelected =
    feeds.length > 0 && feeds.every((feed) => selected.has(feed.id));

  function toggleAllSelected() {
    setSelected(
      allSelected ? new Set() : new Set(feeds.map((feed) => feed.id)),
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Feeds"
        description="Add, categorize, reorder, pause, and remove the sources boring-signal refreshes."
        actions={
          <>
            <Badge variant={atCap ? "warning" : "secondary"}>
              {feeds.length} / {cap} feeds
            </Badge>
            <a
              href="/api/feeds/export"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Download className="size-4" aria-hidden />
              Export OPML
            </a>
            <Button size="sm" onClick={() => setFormOpen(true)}>
              <Plus className="size-4" aria-hidden />
              Add feed
            </Button>
          </>
        }
      />

      {feedsQuery.isPending ? (
        <QuickStatsSkeleton />
      ) : (
        <QuickStats
          stats={[
            {
              label: "Custom feeds",
              value: feeds.length,
              hint: `${cap} slot cap`,
            },
            { label: "Enabled", value: enabledCount, tone: "success" },
            {
              label: "Paused",
              value: pausedCount,
              tone: pausedCount > 0 ? "warning" : "default",
            },
            {
              label: "Categories",
              value: categories.length,
              hint: `${categoryAssignments} source assignments`,
            },
          ]}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Quick report</CardTitle>
          <CardDescription>
            How the configured sources are grouped and enabled.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-2">
          <BarBreakdown
            title="Sources per category"
            items={categories.map((category) => ({
              label: category.name,
              value: category.sources.length,
            }))}
            emptyLabel="No categories yet."
            limit={8}
          />
          <BarBreakdown
            title="Custom feeds by state"
            items={[
              { label: "Enabled", value: enabledCount },
              { label: "Paused", value: pausedCount },
            ]}
            emptyLabel="No custom feeds yet."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sources</CardTitle>
          <CardDescription>
            Built-in sources are always fetched; custom feeds can be paused,
            reordered, or removed. Categories apply to both.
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
            <ErrorState
              message={`Could not load feeds: ${feedsQuery.error.message}`}
              onRetry={() => void feedsQuery.refetch()}
            />
          ) : (
            <div className="space-y-3">
              {categoriesQuery.isError ? (
                <p className="text-sm text-muted-foreground">
                  Categories are unavailable: {categoriesQuery.error.message}
                </p>
              ) : null}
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
                        aria-label="Select all custom feeds"
                        checked={allSelected}
                        onChange={toggleAllSelected}
                        className="size-4 cursor-pointer accent-primary"
                      />
                    </TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Categories</TableHead>
                    <TableHead>Last fetched</TableHead>
                    <TableHead>Last error</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {BUILTIN_SOURCES.map((source) => (
                    <BuiltinRow
                      key={source.key}
                      source={source}
                      health={sourceHealth.get(source.key)}
                      categories={categories}
                      assignedCategoryIds={categoryIdsFor(source.key)}
                      saving={assignCategories.isPending}
                      onSave={(categoryIds, onSaved) =>
                        saveBuiltinCategories(source.key, categoryIds, onSaved)
                      }
                    />
                  ))}
                  {feeds.map((feed, index) => (
                    <FeedRow
                      key={feed.id}
                      feed={feed}
                      selected={selected.has(feed.id)}
                      confirming={confirmingId === feed.id}
                      busy={
                        toggleFeed.isPending ||
                        deleteFeed.isPending ||
                        moveFeed.isPending
                      }
                      saving={editFeed.isPending || assignCategories.isPending}
                      categories={categories}
                      assignedCategoryIds={categoryIdsFor(
                        feedSourceKey(feed.id),
                      )}
                      canMoveUp={index > 0}
                      canMoveDown={index < feeds.length - 1}
                      onMoveUp={() =>
                        moveFeed.mutate({ id: feed.id, direction: "up" })
                      }
                      onMoveDown={() =>
                        moveFeed.mutate({ id: feed.id, direction: "down" })
                      }
                      onSelect={() => toggleSelected(feed.id)}
                      onToggle={() => toggleFeed.mutate(feed)}
                      onConfirm={() => setConfirmingId(feed.id)}
                      onCancel={() => setConfirmingId(null)}
                      onDelete={() => deleteFeed.mutate(feed.id)}
                      onSave={(changes, categoryIds, onSaved) =>
                        saveFeed(feed.id, changes, categoryIds, onSaved)
                      }
                    />
                  ))}
                </TableBody>
              </Table>
              {feeds.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No custom feeds yet. Add an RSS or Atom URL, or import an OPML
                  document to start refreshing.
                </p>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>

      <Sheet
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setPreview(null);
        }}
        title="Add feeds"
        description="Subscribe to a single feed or import a whole OPML document."
        className="max-w-lg"
      >
        <div className="mb-5 inline-flex rounded-md border p-0.5">
          <button
            type="button"
            aria-pressed={formMode === "one"}
            onClick={() => setFormMode("one")}
            className={cn(
              "rounded px-3 py-1.5 text-sm font-medium transition-colors",
              formMode === "one"
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Single feed
          </button>
          <button
            type="button"
            aria-pressed={formMode === "opml"}
            onClick={() => setFormMode("opml")}
            className={cn(
              "rounded px-3 py-1.5 text-sm font-medium transition-colors",
              formMode === "opml"
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Import OPML
          </button>
        </div>

        {formMode === "one" ? (
          <form onSubmit={onSubmitAdd} className="space-y-4">
            <div className="space-y-2">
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
                disabled={addFeed.isPending}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="feed-title">Title (optional)</Label>
              <Input
                id="feed-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Example Blog"
                disabled={addFeed.isPending}
              />
            </div>

            {preview ? (
              <div
                className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3 text-sm"
                role="status"
              >
                <Badge variant="secondary">
                  {preview.format.toUpperCase()}
                </Badge>
                <span className="font-medium">{preview.title}</span>
                <span className="text-muted-foreground">
                  {preview.itemCount} item
                  {preview.itemCount === 1 ? "" : "s"}
                </span>
              </div>
            ) : null}

            {atCap ? (
              <p className="text-sm text-muted-foreground">
                The {cap}-feed limit is reached. Remove a feed to add another.
              </p>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => testFeed.mutate(url.trim())}
                disabled={testFeed.isPending || url.trim() === ""}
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
        ) : (
          <form onSubmit={onSubmitImport} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="opml">OPML document</Label>
              <textarea
                id="opml"
                rows={10}
                value={opml}
                onChange={(event) => setOpml(event.target.value)}
                placeholder={'<?xml version="1.0"?><opml version="2.0">…'}
                disabled={atCap || importOpml.isPending}
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50"
              />
              <p className="text-xs text-muted-foreground">
                Duplicates and feeds past the cap are skipped.
              </p>
            </div>

            {importResult ? (
              <p
                className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground"
                role="status"
              >
                Added {importResult.added}, duplicates {importResult.duplicates}
                , skipped {importResult.skipped}.
              </p>
            ) : null}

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
          </form>
        )}
      </Sheet>

      <ConfirmDialog
        open={bulkConfirm}
        onOpenChange={setBulkConfirm}
        title={`Delete ${selected.size} feed${selected.size === 1 ? "" : "s"}?`}
        description="Their stored items are deleted with them. This cannot be undone."
        confirmLabel="Delete feeds"
        busy={bulkAction.isPending}
        onConfirm={() =>
          bulkAction.mutate({ action: "delete", ids: [...selected] })
        }
      />
    </div>
  );
}

/** View/edit rendering of a source's category assignments. */
function CategoriesCell({
  editing,
  categories,
  assignedIds,
  draftIds,
  saving,
  onChange,
}: {
  editing: boolean;
  categories: CategoryDto[];
  assignedIds: number[];
  draftIds: number[];
  saving: boolean;
  onChange: (next: number[]) => void;
}) {
  if (editing) {
    if (categories.length === 0) {
      return <span className="text-muted-foreground">—</span>;
    }
    return (
      <MultiSelect
        label="Categories"
        options={categories.map((category) => ({
          value: category.id,
          label: category.name,
        }))}
        value={draftIds}
        onChange={onChange}
        disabled={saving}
      />
    );
  }

  if (assignedIds.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <div className="flex max-w-56 flex-wrap gap-1">
      {assignedIds.map((id) => {
        const category = categories.find((entry) => entry.id === id);
        return category ? (
          <Badge key={id} variant="secondary">
            {category.name}
          </Badge>
        ) : null;
      })}
    </div>
  );
}

function BuiltinRow({
  source,
  health,
  categories,
  assignedCategoryIds,
  saving,
  onSave,
}: {
  source: (typeof BUILTIN_SOURCES)[number];
  health: SourceHealthDto | undefined;
  categories: CategoryDto[];
  assignedCategoryIds: number[];
  saving: boolean;
  onSave: (categoryIds: number[], onSaved: () => void) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftCategoryIds, setDraftCategoryIds] =
    useState<number[]>(assignedCategoryIds);

  function startEditing() {
    setDraftCategoryIds(assignedCategoryIds);
    setEditing(true);
  }

  function save() {
    const categoriesChanged =
      draftCategoryIds.length !== assignedCategoryIds.length ||
      draftCategoryIds.some((id) => !assignedCategoryIds.includes(id));
    if (!categoriesChanged) {
      setEditing(false);
      return;
    }
    onSave(draftCategoryIds, () => setEditing(false));
  }

  return (
    <TableRow>
      <TableCell>
        <input
          type="checkbox"
          disabled
          aria-label={`${source.label} is a built-in source`}
          className="size-4 cursor-not-allowed opacity-40"
        />
      </TableCell>
      <TableCell className="font-medium">
        <div className="flex flex-wrap items-center gap-2">
          {source.label}
          <Badge variant="secondary">Built-in</Badge>
        </div>
        <a
          href={source.siteUrl}
          target="_blank"
          rel="noreferrer noopener"
          title={source.siteUrl}
          className="block max-w-[34ch] truncate text-xs font-normal text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {source.siteUrl}
        </a>
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Badge variant="secondary">Always on</Badge>
      </TableCell>
      <TableCell>
        <CategoriesCell
          editing={editing}
          categories={categories}
          assignedIds={assignedCategoryIds}
          draftIds={draftCategoryIds}
          saving={saving}
          onChange={setDraftCategoryIds}
        />
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {formatTimestamp(health?.lastSuccessAt ?? null)}
      </TableCell>
      <TableCell className="max-w-56">
        {health?.lastError ? (
          <span className="text-destructive" title={health.lastError}>
            {truncate(health.lastError, 60)}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-1">
          {editing ? (
            <>
              <Button size="sm" onClick={save} disabled={saving}>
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
          ) : (
            <>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                disabled
                aria-label={`Move ${source.label} up`}
                title="Built-in sources cannot be reordered"
              >
                <ChevronUp className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                disabled
                aria-label={`Move ${source.label} down`}
                title="Built-in sources cannot be reordered"
              >
                <ChevronDown className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                onClick={startEditing}
                disabled={saving}
                aria-label={`Edit categories for ${source.label}`}
                title="Edit categories"
              >
                <Pencil className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                disabled
                aria-label={`Pause ${source.label}`}
                title="Built-in sources are always enabled"
              >
                <Pause className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 text-muted-foreground"
                disabled
                aria-label={`Delete ${source.label}`}
                title="Built-in sources cannot be removed"
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

function FeedRow({
  feed,
  selected,
  confirming,
  busy,
  saving,
  categories,
  assignedCategoryIds,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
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
  categories: CategoryDto[];
  assignedCategoryIds: number[];
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onSelect: () => void;
  onToggle: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onSave: (
    changes: { title?: string; url?: string },
    categoryIds: number[] | null,
    onSaved: () => void,
  ) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(feed.title);
  const [draftUrl, setDraftUrl] = useState(feed.url);
  const [draftCategoryIds, setDraftCategoryIds] =
    useState<number[]>(assignedCategoryIds);

  function startEditing() {
    setDraftTitle(feed.title);
    setDraftUrl(feed.url);
    setDraftCategoryIds(assignedCategoryIds);
    setEditing(true);
  }

  function save() {
    const nextTitle = draftTitle.trim();
    const nextUrl = draftUrl.trim();
    const changes: { title?: string; url?: string } = {};
    if (nextTitle !== feed.title) changes.title = nextTitle;
    if (nextUrl !== feed.url) changes.url = nextUrl;
    const categoriesChanged =
      draftCategoryIds.length !== assignedCategoryIds.length ||
      draftCategoryIds.some((id) => !assignedCategoryIds.includes(id));
    if (
      changes.title === undefined &&
      changes.url === undefined &&
      !categoriesChanged
    ) {
      setEditing(false);
      return;
    }
    onSave(changes, categoriesChanged ? draftCategoryIds : null, () =>
      setEditing(false),
    );
  }

  return (
    <TableRow data-state={selected ? "selected" : undefined}>
      <TableCell>
        <input
          type="checkbox"
          aria-label={`Select ${feed.title}`}
          checked={selected}
          onChange={onSelect}
          className="size-4 cursor-pointer accent-primary"
        />
      </TableCell>
      <TableCell className="font-medium">
        {editing ? (
          <div className="space-y-2">
            <Input
              aria-label="Feed title"
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              disabled={saving}
            />
            <p className="text-xs text-muted-foreground">
              Leave blank to use the title from the feed.
            </p>
            <Input
              aria-label="Feed URL"
              type="url"
              value={draftUrl}
              onChange={(event) => setDraftUrl(event.target.value)}
              disabled={saving}
            />
          </div>
        ) : (
          <>
            <span className="inline-flex flex-wrap items-center gap-2">
              {feed.title}
              {feed.titleOverride ? (
                <Badge variant="outline" title="This name survives refreshes">
                  Custom
                </Badge>
              ) : null}
            </span>
            <a
              href={feed.url}
              target="_blank"
              rel="noreferrer noopener"
              title={feed.url}
              className="block max-w-[34ch] truncate text-xs font-normal text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              {feed.url}
            </a>
          </>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <Badge variant={feed.enabled ? "success" : "secondary"}>
          {feed.enabled ? "Enabled" : "Paused"}
        </Badge>
      </TableCell>
      <TableCell>
        <CategoriesCell
          editing={editing}
          categories={categories}
          assignedIds={assignedCategoryIds}
          draftIds={draftCategoryIds}
          saving={saving}
          onChange={setDraftCategoryIds}
        />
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
        <div className="flex justify-end gap-1">
          {editing ? (
            <>
              <Button
                size="sm"
                onClick={save}
                disabled={saving || !draftUrl.trim()}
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
                size="icon"
                variant="ghost"
                className="size-8"
                onClick={onMoveUp}
                disabled={busy || !canMoveUp}
                aria-label={`Move ${feed.title} up`}
                title="Move up"
              >
                <ChevronUp className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                onClick={onMoveDown}
                disabled={busy || !canMoveDown}
                aria-label={`Move ${feed.title} down`}
                title="Move down"
              >
                <ChevronDown className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                onClick={startEditing}
                disabled={busy}
                aria-label={`Edit ${feed.title}`}
                title="Edit"
              >
                <Pencil className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                onClick={onToggle}
                disabled={busy}
                aria-label={
                  feed.enabled ? `Pause ${feed.title}` : `Enable ${feed.title}`
                }
                title={feed.enabled ? "Pause" : "Enable"}
              >
                {feed.enabled ? (
                  <Pause className="size-4" aria-hidden />
                ) : (
                  <Play className="size-4" aria-hidden />
                )}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                onClick={onConfirm}
                disabled={busy}
                aria-label={`Delete ${feed.title}`}
                title="Delete"
              >
                <Trash2 className="size-4" aria-hidden />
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
