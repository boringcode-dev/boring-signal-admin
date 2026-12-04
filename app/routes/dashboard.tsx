import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Newspaper,
  RefreshCw,
  Rss,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { lazy, Suspense } from "react";
import { Link } from "react-router";
import { toast } from "sonner";

import type {
  DashboardSummary,
  RefreshResult,
  RefreshRunDto,
} from "@shared/reads";

import { ErrorState } from "@/components/error-state";
import { PageHeader } from "@/components/page-header";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api";
import { formatClockTime, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Health {
  ok: boolean;
  bindings: {
    dbAdmin: "ok" | "error";
    dbSignal: "ok" | "error";
  };
}

// Recharts is heavy; keep it out of the initial bundle by loading the chart
// section only when the dashboard renders.
const TrendCharts = lazy(() => import("@/components/trend-charts"));

export function meta() {
  return [{ title: "Dashboard · Boring Signal Admin" }];
}

export default function Dashboard() {
  const queryClient = useQueryClient();

  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => apiFetch<Health>("/health"),
  });

  const summary = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiFetch<DashboardSummary>("/dashboard"),
  });

  const runs = useQuery({
    queryKey: ["refresh-runs", 5],
    queryFn: () => apiFetch<RefreshRunDto[]>("/refresh-runs?limit=5"),
  });

  const refreshAll = useMutation({
    mutationFn: () =>
      apiFetch<RefreshResult>("/refresh", {
        method: "POST",
        body: JSON.stringify({}),
      }),
    onSuccess: (result) => {
      toast.success(
        `Refresh queued for ${result.published} source${
          result.published === 1 ? "" : "s"
        }`,
      );
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["refresh-runs"] });
      void queryClient.invalidateQueries({ queryKey: ["sources"] });
      void queryClient.invalidateQueries({ queryKey: ["items"] });
      void queryClient.invalidateQueries({ queryKey: ["digests"] });
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description="Infrastructure and content status for the admin."
        actions={
          <Button
            onClick={() => refreshAll.mutate()}
            disabled={refreshAll.isPending}
          >
            <RefreshCw
              className={cn("size-4", refreshAll.isPending && "animate-spin")}
              aria-hidden
            />
            Refresh all
          </Button>
        }
      />

      {summary.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-24 w-full" />
          ))}
        </div>
      ) : summary.isError ? (
        <ErrorState
          message={`Could not load the dashboard summary: ${summary.error.message}`}
          onRetry={() => void summary.refetch()}
        />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label="Items"
              value={summary.data.itemsTotal}
              hint="stored across all sources"
              icon={Newspaper}
              to="/items"
            />
            <Stat
              label="Feeds"
              value={summary.data.feedsEnabled}
              hint={`${summary.data.feedsTotal} configured`}
              icon={Rss}
              to="/feeds"
            />
            <Stat
              label="Healthy sources"
              value={summary.data.sourcesHealthy}
              hint="refreshing within SLO"
              icon={Activity}
              to="/sources?state=ok"
            />
            <Stat
              label="Needs attention"
              value={summary.data.sourcesAttention}
              hint={
                summary.data.sourcesAttention > 0
                  ? "degraded or stalled"
                  : "all sources healthy"
              }
              icon={AlertTriangle}
              to="/sources?state=attention"
              tone={summary.data.sourcesAttention > 0 ? "warning" : "default"}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Snapshot at {formatClockTime(summary.dataUpdatedAt)}
          </p>

          <Card>
            <CardHeader className="flex-row items-start justify-between gap-3">
              <div className="space-y-1.5">
                <CardTitle>Latest digest</CardTitle>
                <CardDescription>
                  The most recent generated briefing window.
                </CardDescription>
              </div>
              <Link
                to="/digests"
                className={cn(
                  buttonVariants({ variant: "ghost", size: "sm" }),
                  "shrink-0",
                )}
              >
                View all
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </CardHeader>
            <CardContent>
              {summary.data.latestDigest ? (
                <div className="space-y-1 text-sm">
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(summary.data.latestDigest.windowStart)} —{" "}
                    {formatDateTime(summary.data.latestDigest.windowEnd)}
                  </p>
                  <p className="font-medium">
                    {summary.data.latestDigest.headline ??
                      "Digest body has no headline."}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {summary.data.latestDigest.model} · created{" "}
                    {formatDateTime(summary.data.latestDigest.createdAt)}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No digest has been generated yet.
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <Suspense
        fallback={
          <Card>
            <CardHeader>
              <CardTitle>Trends</CardTitle>
              <CardDescription>Loading charts…</CardDescription>
            </CardHeader>
            <CardContent>
              <Skeleton className="h-56 w-full" />
            </CardContent>
          </Card>
        }
      >
        <TrendCharts />
      </Suspense>

      <Card>
        <CardHeader>
          <CardTitle>Recent refreshes</CardTitle>
          <CardDescription>
            The last five refresh receipts, newest first. A source is flagged
            when its state did not advance within five minutes of the run.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {runs.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-full" />
            </div>
          ) : runs.isError ? (
            <ErrorState
              message={`Could not load refresh receipts: ${runs.error.message}`}
              onRetry={() => void runs.refetch()}
            />
          ) : runs.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No refresh has been triggered yet.
            </p>
          ) : (
            <ul className="divide-y">
              {runs.data.map((run) => (
                <li
                  key={run.id}
                  className="space-y-1 py-3 first:pt-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">
                      {formatDateTime(run.createdAt)} · {run.triggeredBy}
                    </span>
                    <Badge
                      variant={
                        run.failedSources.length > 0 ? "destructive" : "success"
                      }
                    >
                      {run.publishedCount}/{run.sources.length} queued
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {run.sources.length > 0
                      ? run.sources.join(", ")
                      : "no sources"}
                  </p>
                  {run.failedSources.length > 0 ? (
                    <p className="text-xs text-destructive">
                      Failed: {run.failedSources.join(", ")}
                    </p>
                  ) : null}
                  {run.didNotAdvance.length > 0 ? (
                    <p className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant="warning">did not advance</Badge>
                      <span className="text-muted-foreground">
                        {run.didNotAdvance.join(", ")}
                      </span>
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Bindings</CardTitle>
          <CardDescription>
            Both databases must answer before feed and source screens work.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {health.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-6 w-56" />
              <Skeleton className="h-6 w-56" />
            </div>
          ) : health.isError ? (
            <ErrorState
              message={`Health check failed: ${health.error.message}`}
              onRetry={() => void health.refetch()}
            />
          ) : (
            <ul className="space-y-2 text-sm">
              <BindingRow
                label="boring-signal-admin (auth)"
                status={health.data.bindings.dbAdmin}
              />
              <BindingRow
                label="boring-signal (feeds & items)"
                status={health.data.bindings.dbSignal}
              />
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  icon: Icon,
  to,
  tone = "default",
}: {
  label: string;
  value: number;
  hint?: string;
  icon: LucideIcon;
  to: string;
  tone?: "default" | "warning";
}) {
  return (
    <Link
      to={to}
      className={cn(
        "group flex items-start justify-between gap-3 rounded-xl border bg-card p-5 shadow-sm transition-colors hover:border-ring/60 hover:bg-accent/30",
        tone === "warning" &&
          "border-destructive/40 hover:border-destructive/60",
      )}
    >
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <p className="mt-1.5 text-2xl font-semibold tabular-nums">{value}</p>
        {hint ? (
          <p className="mt-1 truncate text-xs text-muted-foreground">{hint}</p>
        ) : null}
      </div>
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground transition-colors group-hover:text-foreground",
          tone === "warning" && "bg-destructive/10 text-destructive",
        )}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
    </Link>
  );
}

function BindingRow({
  label,
  status,
}: {
  label: string;
  status: "ok" | "error";
}) {
  const ok = status === "ok";
  return (
    <li className="flex items-center justify-between gap-3">
      <span>{label}</span>
      <Badge variant={ok ? "success" : "destructive"}>
        {ok ? (
          <CheckCircle2 className="mr-1 size-3" aria-hidden />
        ) : (
          <XCircle className="mr-1 size-3" aria-hidden />
        )}
        {ok ? "reachable" : "unreachable"}
      </Badge>
    </li>
  );
}
