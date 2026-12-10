import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Download, Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import type { SavedUsageRow } from "@shared/reads";
import {
  MAX_RETENTION_DAYS,
  MIN_RETENTION_DAYS,
  type SavedPurgeResult,
  type SavedRetentionRunResult,
  type SavedRetentionSetting,
} from "@shared/saved";

import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageHeader } from "@/components/page-header";
import {
  BarBreakdown,
  QuickStats,
  QuickStatsSkeleton,
} from "@/components/quick-stats";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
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
import { formatBytes, formatDateTime } from "@/lib/format";

export function meta() {
  return [{ title: "Saved · signal. Admin" }];
}

export default function Saved() {
  const queryClient = useQueryClient();
  const usage = useQuery({
    queryKey: ["saved"],
    queryFn: () => apiFetch<SavedUsageRow[]>("/saved?limit=50"),
  });
  const retention = useQuery({
    queryKey: ["saved-retention"],
    queryFn: () => apiFetch<SavedRetentionSetting>("/saved/retention"),
  });

  const [daysInput, setDaysInput] = useState<string | null>(null);
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [confirmRetention, setConfirmRetention] = useState(false);

  const savedDays = retention.data?.days ?? null;
  const daysValue = daysInput ?? (savedDays === null ? "" : String(savedDays));

  const usageRows = usage.data ?? [];
  const archivedArticles = usageRows.reduce(
    (total, row) => total + row.articleCount,
    0,
  );
  const storedBytes = usageRows.reduce(
    (total, row) => total + row.totalBytes,
    0,
  );

  const saveRetention = useMutation({
    mutationFn: (days: number) =>
      apiFetch<SavedRetentionSetting>("/saved/retention", {
        method: "PUT",
        body: JSON.stringify({ days }),
      }),
    onSuccess: async (setting) => {
      setDaysInput(null);
      toast.success(
        setting.days === null
          ? "Retention cleared"
          : `Retention set to ${setting.days} day${setting.days === 1 ? "" : "s"}`,
      );
      await queryClient.invalidateQueries({ queryKey: ["saved-retention"] });
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not save the retention setting.")),
  });

  const runRetention = useMutation({
    mutationFn: () =>
      apiFetch<SavedRetentionRunResult>("/saved/retention/run", {
        method: "POST",
      }),
    onSuccess: async (result) => {
      setConfirmRetention(false);
      toast.success(
        result.deleted === 0
          ? "No archived articles were older than the window."
          : `Deleted ${result.deleted} archived article${result.deleted === 1 ? "" : "s"}.`,
      );
      await queryClient.invalidateQueries({ queryKey: ["saved"] });
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not run retention.")),
  });

  const purge = useMutation({
    mutationFn: (keyHash: string) =>
      apiFetch<SavedPurgeResult>("/saved/purge", {
        method: "POST",
        body: JSON.stringify({ keyHash }),
      }),
    onSuccess: async (result) => {
      setConfirmingKey(null);
      toast.success(
        `Purged ${result.deleted} archived article${result.deleted === 1 ? "" : "s"}.`,
      );
      await queryClient.invalidateQueries({ queryKey: ["saved"] });
    },
    onError: (error) => {
      setConfirmingKey(null);
      toast.error(errorMessage(error, "Could not purge the archive."));
    },
  });

  function onSubmitRetention(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const days = Number(daysValue);
    if (
      !Number.isInteger(days) ||
      days < MIN_RETENTION_DAYS ||
      days > MAX_RETENTION_DAYS
    ) {
      toast.error(
        `Enter a whole number of days between ${MIN_RETENTION_DAYS} and ${MAX_RETENTION_DAYS}.`,
      );
      return;
    }
    saveRetention.mutate(days);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Saved"
        description="Read-later archive usage per client key, largest first."
        actions={
          <a
            href="/api/saved/export?format=csv"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <Download className="size-4" aria-hidden />
            Export CSV
          </a>
        }
      />

      {usage.isPending ? (
        <QuickStatsSkeleton />
      ) : (
        <QuickStats
          stats={[
            {
              label: "Client keys",
              value: usageRows.length,
              hint: "read-later identities",
            },
            {
              label: "Archived articles",
              value: archivedArticles.toLocaleString(),
              hint: "stored offline copies",
            },
            {
              label: "Stored payload",
              value: formatBytes(storedBytes),
              hint:
                usageRows.length > 0
                  ? `avg ${formatBytes(Math.round(storedBytes / Math.max(1, archivedArticles)))}/article`
                  : "no archives yet",
            },
            {
              label: "Largest archive",
              value:
                usageRows.length > 0
                  ? formatBytes(
                      usageRows.reduce(
                        (largest, row) => Math.max(largest, row.totalBytes),
                        0,
                      ),
                    )
                  : "—",
            },
          ]}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Quick report</CardTitle>
          <CardDescription>Where the archive bytes live.</CardDescription>
        </CardHeader>
        <CardContent>
          <BarBreakdown
            title="Largest archives by key"
            items={usageRows.map((row) => ({
              label: row.maskedKey,
              value: row.totalBytes,
            }))}
            emptyLabel="No archived articles yet."
            formatValue={formatBytes}
            limit={8}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Retention</CardTitle>
          <CardDescription>
            Delete archived articles older than the configured window. Run it
            manually; nothing is deleted until you do.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={onSubmitRetention}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="space-y-2 sm:w-48">
              <Label htmlFor="retention-days">Keep for (days)</Label>
              <Input
                id="retention-days"
                type="number"
                min={MIN_RETENTION_DAYS}
                max={MAX_RETENTION_DAYS}
                value={daysValue}
                onChange={(event) => setDaysInput(event.target.value)}
                placeholder="e.g. 90"
                disabled={retention.isPending || saveRetention.isPending}
              />
            </div>
            <Button
              type="submit"
              disabled={
                retention.isPending ||
                saveRetention.isPending ||
                daysValue.trim() === ""
              }
            >
              {saveRetention.isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : null}
              Save
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmRetention(true)}
              disabled={savedDays === null || runRetention.isPending}
            >
              {runRetention.isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : null}
              Run retention
            </Button>
          </form>
          {retention.isError ? (
            <p className="mt-3 text-sm text-destructive" role="alert">
              Could not load retention: {retention.error.message}
            </p>
          ) : savedDays === null ? (
            <p className="mt-3 text-sm text-muted-foreground" role="status">
              No retention window is set. Save a value before running.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Archive usage</CardTitle>
          <CardDescription>
            Keys are masked; purging uses the full key hash behind the scenes.
            Sizes are the stored article blocks on disk.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {usage.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : usage.isError ? (
            <ErrorState
              message={`Could not load saved usage: ${usage.error.message}`}
              onRetry={() => void usage.refetch()}
            />
          ) : usage.data.length === 0 ? (
            <EmptyState
              icon={Bookmark}
              title="No archived articles yet"
              description="Articles saved from the reader appear here with their storage usage."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Key</TableHead>
                  <TableHead>Articles</TableHead>
                  <TableHead>Total bytes</TableHead>
                  <TableHead>Newest archive</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usage.data.map((row) => (
                  <TableRow key={row.keyHash}>
                    <TableCell className="font-mono text-xs">
                      {row.maskedKey}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {row.articleCount}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatBytes(row.totalBytes)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDateTime(row.newestArchivedAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        {confirmingKey === row.keyHash ? (
                          <>
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => purge.mutate(row.keyHash)}
                              disabled={purge.isPending}
                            >
                              {purge.isPending ? (
                                <Loader2
                                  className="size-4 animate-spin"
                                  aria-hidden
                                />
                              ) : null}
                              Confirm
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setConfirmingKey(null)}
                              disabled={purge.isPending}
                            >
                              Cancel
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setConfirmingKey(row.keyHash)}
                            disabled={purge.isPending}
                          >
                            Purge
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmRetention}
        onOpenChange={setConfirmRetention}
        title="Run retention now?"
        description={
          savedDays === null
            ? "No retention window is set."
            : `Archived articles older than ${savedDays} day${
                savedDays === 1 ? "" : "s"
              } will be deleted. This cannot be undone.`
        }
        confirmLabel="Run retention"
        busy={runRetention.isPending}
        onConfirm={() => runRetention.mutate()}
      />
    </div>
  );
}

function errorMessage(error: Error, fallback: string): string {
  return error instanceof ApiError && error.detail ? error.detail : fallback;
}
