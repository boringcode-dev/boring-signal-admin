import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";

import type {
  RefreshResult,
  RefreshRunDto,
  SourceErrorKind,
  SourceHealthDto,
  SourceState,
} from "@shared/reads";

import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageHeader } from "@/components/page-header";
import {
  BarBreakdown,
  QuickStats,
  QuickStatsSkeleton,
} from "@/components/quick-stats";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATE_LABEL: Record<SourceState, string> = {
  ok: "Healthy",
  degraded: "Degraded",
  stalled: "Stalled",
  disabled: "Paused",
};

const STATE_VARIANT: Record<SourceState, NonNullable<BadgeProps["variant"]>> = {
  ok: "success",
  degraded: "warning",
  stalled: "destructive",
  disabled: "secondary",
};

const ERROR_KIND_LABEL: Record<SourceErrorKind, string> = {
  rate_limited: "Rate limited",
  http_error: "HTTP error",
  parse_error: "Parse error",
  unreachable: "Unreachable",
};

type SourceFilter = "all" | "attention" | "ok" | "disabled";

const FILTERS: Array<{ value: SourceFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "attention", label: "Needs attention" },
  { value: "ok", label: "Healthy" },
  { value: "disabled", label: "Paused" },
];

function readFilter(value: string | null): SourceFilter {
  return value === "attention" || value === "ok" || value === "disabled"
    ? value
    : "all";
}

function matchesFilter(state: SourceState, filter: SourceFilter): boolean {
  if (filter === "all") return true;
  if (filter === "attention")
    return state === "degraded" || state === "stalled";
  return state === filter;
}

export function meta() {
  return [{ title: "Sources · signal. Admin" }];
}

export default function Sources() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = readFilter(searchParams.get("state"));

  const sources = useQuery({
    queryKey: ["sources"],
    queryFn: () => apiFetch<SourceHealthDto[]>("/sources"),
  });

  // The newest receipt drives the "did not advance" highlight. The server
  // applies the grace window, so a just-queued run produces no flags.
  const latestRun = useQuery({
    queryKey: ["refresh-runs", 1],
    queryFn: () => apiFetch<RefreshRunDto[]>("/refresh-runs?limit=1"),
  });
  const didNotAdvance = new Set(latestRun.data?.[0]?.didNotAdvance ?? []);

  const refresh = useMutation({
    mutationFn: (input: { source?: string } = {}) =>
      apiFetch<RefreshResult>("/refresh", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: (result) => {
      toast.success(
        `Refresh queued for ${result.sources.length} source${
          result.sources.length === 1 ? "" : "s"
        }`,
      );
      void queryClient.invalidateQueries({ queryKey: ["sources"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["refresh-runs"] });
    },
    onError: (error) => toast.error(error.message),
  });

  const rows = sources.data ?? [];
  const counts: Record<SourceFilter, number> = {
    all: rows.length,
    attention: rows.filter((row) => matchesFilter(row.state, "attention"))
      .length,
    ok: rows.filter((row) => row.state === "ok").length,
    disabled: rows.filter((row) => row.state === "disabled").length,
  };
  const visible = rows.filter((row) => matchesFilter(row.state, filter));

  function setFilter(next: SourceFilter) {
    setSearchParams(next === "all" ? {} : { state: next }, { replace: true });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sources"
        description="Built-in sources and user feeds, with derived freshness health."
        actions={
          <Button
            onClick={() => refresh.mutate({})}
            disabled={refresh.isPending}
          >
            <RefreshCw
              className={cn("size-4", refresh.isPending && "animate-spin")}
              aria-hidden
            />
            Refresh all
          </Button>
        }
      />

      {sources.isPending ? (
        <QuickStatsSkeleton />
      ) : (
        <QuickStats
          stats={[
            {
              label: "Sources",
              value: counts.all,
              hint: `${rows.filter((row) => row.kind === "feed").length} custom feeds`,
            },
            {
              label: "Healthy",
              value: counts.ok,
              tone: "success",
            },
            {
              label: "Needs attention",
              value: counts.attention,
              tone: counts.attention > 0 ? "warning" : "default",
              hint: "degraded or stalled",
            },
            { label: "Paused", value: counts.disabled },
          ]}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Quick report</CardTitle>
          <CardDescription>Source health at a glance.</CardDescription>
        </CardHeader>
        <CardContent>
          <BarBreakdown
            title="Sources by state"
            items={[
              {
                label: "Healthy",
                value: rows.filter((row) => row.state === "ok").length,
              },
              {
                label: "Degraded",
                value: rows.filter((row) => row.state === "degraded").length,
              },
              {
                label: "Stalled",
                value: rows.filter((row) => row.state === "stalled").length,
              },
              {
                label: "Paused",
                value: rows.filter((row) => row.state === "disabled").length,
              },
            ]}
            emptyLabel="No sources configured."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Refresh health</CardTitle>
          <CardDescription>
            A source is degraded when its latest attempt failed inside the
            freshness SLO, and stalled once it has not succeeded for too long.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {sources.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : sources.isError ? (
            <ErrorState
              message={`Could not load sources: ${sources.error.message}`}
              onRetry={() => void sources.refetch()}
            />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={Activity}
              title="No sources configured"
              description="Built-in sources appear here once the signal worker reports its first sync."
            />
          ) : (
            <>
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Filter sources by state"
              >
                {FILTERS.map((option) => {
                  const active = option.value === filter;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(option.value)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                        active
                          ? "border-transparent bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                      )}
                    >
                      {option.label}
                      <span
                        className={cn(
                          "tabular-nums",
                          active ? "opacity-80" : "text-muted-foreground/70",
                        )}
                      >
                        {counts[option.value]}
                      </span>
                    </button>
                  );
                })}
              </div>

              {visible.length === 0 ? (
                <EmptyState
                  icon={Activity}
                  title="No sources match this filter"
                  description="Every source is currently in a different state."
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setFilter("all")}
                    >
                      Show all sources
                    </Button>
                  }
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Source</TableHead>
                      <TableHead>Kind</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead>Last success</TableHead>
                      <TableHead>Last error</TableHead>
                      <TableHead>Failures</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((source) => {
                      const pending =
                        refresh.isPending &&
                        refresh.variables?.source === source.source;
                      const flagged = didNotAdvance.has(source.source);
                      return (
                        <TableRow
                          key={source.source}
                          className={flagged ? "bg-destructive/5" : undefined}
                        >
                          <TableCell>
                            <div className="font-medium">{source.label}</div>
                            <div className="font-mono text-xs text-muted-foreground">
                              {source.source}
                            </div>
                          </TableCell>
                          <TableCell>
                            {source.kind === "builtin" ? "Built-in" : "Feed"}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-col items-start gap-1">
                              <Badge variant={STATE_VARIANT[source.state]}>
                                {STATE_LABEL[source.state]}
                              </Badge>
                              {flagged ? (
                                <Badge variant="warning">did not advance</Badge>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {formatDateTime(source.lastSuccessAt)}
                          </TableCell>
                          <TableCell
                            className="text-muted-foreground"
                            title={source.lastError ?? undefined}
                          >
                            {source.lastErrorKind
                              ? ERROR_KIND_LABEL[source.lastErrorKind]
                              : "—"}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {source.consecutiveFailures}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                refresh.mutate({ source: source.source })
                              }
                              disabled={!source.enabled || pending}
                              title={
                                source.enabled
                                  ? undefined
                                  : "Enable the feed to refresh it"
                              }
                            >
                              <RefreshCw
                                className={cn(
                                  "size-3",
                                  pending && "animate-spin",
                                )}
                                aria-hidden
                              />
                              Refresh
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
