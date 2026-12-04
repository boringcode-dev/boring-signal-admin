import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";

import type {
  RefreshResult,
  RefreshRunDto,
  SourceHealthDto,
  SourceState,
} from "@shared/reads";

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
  ok: "ok",
  degraded: "degraded",
  stalled: "stalled",
  disabled: "disabled",
};

const STATE_VARIANT: Record<SourceState, NonNullable<BadgeProps["variant"]>> = {
  ok: "success",
  degraded: "warning",
  stalled: "destructive",
  disabled: "secondary",
};

export function meta() {
  return [{ title: "Sources · Boring Signal Admin" }];
}

export default function Sources() {
  const queryClient = useQueryClient();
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
    mutationFn: (input: { source: string }) =>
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Sources</h1>
        <p className="text-sm text-muted-foreground">
          Built-in sources and user feeds, with derived freshness health.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Refresh health</CardTitle>
          <CardDescription>
            A source is degraded when its latest attempt failed inside the
            freshness SLO, and stalled once it has not succeeded for too long.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sources.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : sources.isError ? (
            <p className="text-sm text-destructive" role="alert">
              Could not load sources: {sources.error.message}
            </p>
          ) : sources.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sources are configured.
            </p>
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
                {sources.data.map((source) => {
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
                      <TableCell className="text-muted-foreground">
                        {source.lastErrorKind ?? "—"}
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
                            className={cn("size-3", pending && "animate-spin")}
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
        </CardContent>
      </Card>
    </div>
  );
}
