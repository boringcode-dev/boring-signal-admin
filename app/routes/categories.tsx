import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Plus,
  Tags,
  Trash2,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import {
  BUILTIN_SOURCES,
  type CategoryDto,
  type CategoryListResponse,
} from "@shared/categories";
import type { FeedListResponse } from "@shared/feeds";

import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageHeader } from "@/components/page-header";
import {
  BarBreakdown,
  QuickStats,
  QuickStatsSkeleton,
} from "@/components/quick-stats";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  return [{ title: "Categories · signal. Admin" }];
}

export default function Categories() {
  const queryClient = useQueryClient();
  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => apiFetch<CategoryListResponse>("/categories"),
  });
  const feedsQuery = useQuery({
    queryKey: ["feeds"],
    queryFn: () => apiFetch<FeedListResponse>("/feeds"),
  });

  const categories = categoriesQuery.data?.categories ?? [];
  const feedTitles = new Map(
    (feedsQuery.data?.feeds ?? []).map((feed) => [feed.id, feed.title]),
  );

  const totalSources =
    BUILTIN_SOURCES.length + (feedsQuery.data?.feeds.length ?? 0);
  const taggedSources = new Set(
    categories.flatMap((category) => category.sources),
  ).size;
  const assignments = categories.reduce(
    (total, category) => total + category.sources.length,
    0,
  );

  const [name, setName] = useState("");
  const [confirmingId, setConfirmingId] = useState<number | null>(null);

  function invalidateCategories() {
    return queryClient.invalidateQueries({ queryKey: ["categories"] });
  }

  const createCategory = useMutation({
    mutationFn: () =>
      apiFetch<CategoryDto>("/categories", {
        method: "POST",
        body: JSON.stringify({ name }),
      }),
    onSuccess: async (category) => {
      setName("");
      toast.success(`Created ${category.name}`);
      await invalidateCategories();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        toast.error("A category with that name already exists.");
        return;
      }
      toast.error(errorMessage(error, "Could not create the category."));
    },
  });

  const renameCategory = useMutation({
    mutationFn: (change: { id: number; name: string }) =>
      apiFetch<CategoryDto>(`/categories/${change.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: change.name }),
      }),
    onSuccess: async () => {
      toast.success("Category renamed");
      await invalidateCategories();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        toast.error("A category with that name already exists.");
        return;
      }
      toast.error(errorMessage(error, "Could not rename the category."));
    },
  });

  const moveCategory = useMutation({
    mutationFn: (move: { id: number; direction: "up" | "down" }) =>
      apiFetch<CategoryListResponse>(`/categories/${move.id}/move`, {
        method: "POST",
        body: JSON.stringify({ direction: move.direction }),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData(["categories"], result);
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not reorder the category.")),
  });

  const deleteCategory = useMutation({
    mutationFn: (id: number) =>
      apiFetch<void>(`/categories/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setConfirmingId(null);
      toast.success("Category removed");
      await invalidateCategories();
    },
    onError: (error) => {
      setConfirmingId(null);
      toast.error(errorMessage(error, "Could not remove the category."));
    },
  });

  function onSubmitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    createCategory.mutate();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Categories"
        description="Free-text interest groups for the built-in sources and custom feeds. Users pick interests in the app's Settings to narrow the feed picker."
      />

      {categoriesQuery.isPending ? (
        <QuickStatsSkeleton />
      ) : (
        <QuickStats
          stats={[
            {
              label: "Categories",
              value: categories.length,
              hint: `${assignments} assignments`,
            },
            {
              label: "Tagged sources",
              value: taggedSources,
              hint: `${totalSources} available`,
            },
            {
              label: "Untagged sources",
              value: Math.max(0, totalSources - taggedSources),
              tone: totalSources - taggedSources > 0 ? "warning" : "success",
            },
            {
              label: "Avg sources per category",
              value:
                categories.length > 0
                  ? (assignments / categories.length).toFixed(1)
                  : "—",
            },
          ]}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Quick report</CardTitle>
          <CardDescription>
            How many sources each category groups.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BarBreakdown
            title="Sources per category"
            items={categories.map((category) => ({
              label: category.name,
              value: category.sources.length,
            }))}
            emptyLabel="No categories yet."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Add category</CardTitle>
          <CardDescription>
            Names are unique, ignoring case. Deleting a category unassigns it
            from every source without touching the sources themselves.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={onSubmitCreate}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="min-w-56 flex-1 space-y-2">
              <Label htmlFor="category-name">Name</Label>
              <Input
                id="category-name"
                value={name}
                maxLength={40}
                required
                onChange={(event) => setName(event.target.value)}
                placeholder="AI & Machine Learning"
                disabled={createCategory.isPending}
              />
            </div>
            <Button
              type="submit"
              disabled={createCategory.isPending || name.trim() === ""}
            >
              {createCategory.isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Plus className="size-4" aria-hidden />
              )}
              Add category
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Configured categories</CardTitle>
          <CardDescription>
            Order here is the order the app and settings use.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {categoriesQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : categoriesQuery.isError ? (
            <ErrorState
              message={`Could not load categories: ${categoriesQuery.error.message}`}
              onRetry={() => void categoriesQuery.refetch()}
            />
          ) : categories.length === 0 ? (
            <EmptyState
              icon={Tags}
              title="No categories yet"
              description="Create a category, then assign it to sources from the Feeds page."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Assigned sources</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {categories.map((category, index) => (
                  <CategoryRow
                    key={category.id}
                    category={category}
                    feedTitles={feedTitles}
                    confirming={confirmingId === category.id}
                    busy={renameCategory.isPending || deleteCategory.isPending}
                    saving={renameCategory.isPending}
                    canMoveUp={index > 0}
                    canMoveDown={index < categories.length - 1}
                    moving={moveCategory.isPending}
                    onMoveUp={() =>
                      moveCategory.mutate({ id: category.id, direction: "up" })
                    }
                    onMoveDown={() =>
                      moveCategory.mutate({
                        id: category.id,
                        direction: "down",
                      })
                    }
                    onRename={(next) =>
                      renameCategory.mutate({ id: category.id, name: next })
                    }
                    onConfirm={() => setConfirmingId(category.id)}
                    onCancel={() => setConfirmingId(null)}
                    onDelete={() => deleteCategory.mutate(category.id)}
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmingId !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmingId(null);
        }}
        title="Delete this category?"
        description="It is unassigned from every source. The sources themselves are not deleted."
        confirmLabel="Delete category"
        busy={deleteCategory.isPending}
        onConfirm={() => {
          if (confirmingId !== null) deleteCategory.mutate(confirmingId);
        }}
      />
    </div>
  );
}

function CategoryRow({
  category,
  feedTitles,
  confirming,
  busy,
  saving,
  moving,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onRename,
  onConfirm,
  onCancel,
  onDelete,
}: {
  category: CategoryDto;
  feedTitles: Map<number, string>;
  confirming: boolean;
  busy: boolean;
  saving: boolean;
  moving: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRename: (name: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(category.name);

  function startEditing() {
    setDraftName(category.name);
    setEditing(true);
  }

  function save() {
    const next = draftName.trim();
    if (next === category.name) {
      setEditing(false);
      return;
    }
    onRename(next);
    setEditing(false);
  }

  return (
    <TableRow>
      <TableCell className="font-medium">
        {editing ? (
          <Input
            aria-label="Category name"
            value={draftName}
            maxLength={40}
            onChange={(event) => setDraftName(event.target.value)}
            disabled={saving}
          />
        ) : (
          category.name
        )}
      </TableCell>
      <TableCell>
        {category.sources.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {category.sources.map((source) => (
              <Badge key={source} variant="secondary">
                {sourceLabel(source, feedTitles)}
              </Badge>
            ))}
          </div>
        )}
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-1">
          {editing ? (
            <>
              <Button
                size="sm"
                onClick={save}
                disabled={saving || draftName.trim() === ""}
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
                disabled={moving || !canMoveUp}
                aria-label={`Move ${category.name} up`}
                title="Move up"
              >
                <ChevronUp className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                onClick={onMoveDown}
                disabled={moving || !canMoveDown}
                aria-label={`Move ${category.name} down`}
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
                aria-label={`Rename ${category.name}`}
                title="Rename"
              >
                <Pencil className="size-4" aria-hidden />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                onClick={onConfirm}
                disabled={busy}
                aria-label={`Delete ${category.name}`}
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

/** Resolves a source key to its display label; feed titles come from the
 * feeds list, which may not be loaded yet. */
function sourceLabel(source: string, feedTitles: Map<number, string>): string {
  const builtin = BUILTIN_SOURCES.find((entry) => entry.key === source);
  if (builtin) return builtin.label;
  if (source.startsWith("feed:")) {
    const feedId = Number(source.slice("feed:".length));
    return feedTitles.get(feedId) ?? source;
  }
  return source;
}

function errorMessage(error: Error, fallback: string): string {
  return error instanceof ApiError && error.detail ? error.detail : fallback;
}
