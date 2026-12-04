import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, RefreshCw, XCircle } from "lucide-react";
import { lazy, Suspense } from "react";
import { toast } from "sonner";

import type {
  DashboardSummary,
  RefreshResult,
  RefreshRunDto,
} from "@shared/reads";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Infrastructure and content status for the admin.
          </p>
        </div>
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
      </div>

      {summary.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-24 w-full" />
          ))}
        </div>
      ) : summary.isError ? (
        <p className="text-sm text-destructive" role="alert">
          Could not load the dashboard summary: {summary.error.message}
        </p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Items" value={summary.data.itemsTotal} />
            <Stat
              label="Feeds"
              value={summary.data.feedsEnabled}
              hint={`${summary.data.feedsTotal} total`}
            />
            <Stat label="Healthy sources" value={summary.data.sourcesHealthy} />
            <Stat
              label="Needs attention"
              value={summary.data.sourcesAttention}
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Latest digest</CardTitle>
              <CardDescription>
                The most recent generated briefing window.
              </CardDescription>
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
            <p className="text-sm text-destructive" role="alert">
              Could not load refresh receipts: {runs.error.message}
            </p>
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
            <p className="text-sm text-destructive" role="alert">
              Health check failed: {health.error.message}
            </p>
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
}: {
  label: string;
  value: number;
  hint?: string;
}) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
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
