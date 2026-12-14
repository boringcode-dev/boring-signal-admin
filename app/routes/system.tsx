import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  BUDGET_ALERT_THRESHOLD_STEP,
  DEFAULT_BUDGET_ALERT_THRESHOLD_PCT,
  MAX_BUDGET_ALERT_THRESHOLD_PCT,
  MIN_BUDGET_ALERT_THRESHOLD_PCT,
  type BudgetAlertTestDto,
} from "@shared/budget";
import {
  FREE_TIER_LIMITS,
  type AnalyticsDto,
  type AnalyticsMetric,
  type BindingHealthStatus,
  type BudgetAlertDto,
  type BuildInfoDto,
  type SummaryStatsDto,
  type SystemConfigDto,
  type SystemOverviewDto,
  type TableUsageDto,
} from "@shared/system";

import { ErrorState } from "@/components/error-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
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
import { formatBytes, formatDateTime, safeExternalUrl } from "@/lib/format";
import { cn } from "@/lib/utils";

const HOUR_MS = 60 * 60 * 1000;

function formatDuration(ms: number): string {
  const hours = ms / HOUR_MS;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}

function formatNumber(value: number): string {
  return value.toLocaleString();
}

export function meta() {
  return [{ title: "System · signal. Admin" }];
}

export default function System() {
  const system = useQuery({
    queryKey: ["system"],
    queryFn: () => apiFetch<SystemOverviewDto>("/system"),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="System"
        description="Deployment, storage, and free-tier budget status."
      />

      {system.isPending ? (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-48 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : system.isError ? (
        <ErrorState
          message={`Could not load system status: ${system.error.message}`}
          onRetry={() => void system.refetch()}
        />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <ConfigCard config={system.data.config} />
            <BuildCard build={system.data.build} />
          </div>

          <TablesCard tables={system.data.tables} />

          <SummariesCard summaries={system.data.summaries} />

          <BudgetCard
            analytics={system.data.analytics}
            tables={system.data.tables}
            budgetAlert={system.data.budgetAlert}
          />

          <div className="grid gap-4 lg:grid-cols-2">
            <SloCard config={system.data.config} />
            <BindingsCard bindings={system.data.bindings} />
          </div>
        </>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className={cn("mt-0.5 break-all", mono && "font-mono text-xs")}>
        {value}
      </dd>
    </div>
  );
}

function ConfigCard({ config }: { config: SystemConfigDto }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Configuration</CardTitle>
        <CardDescription>
          Effective values assembled from the deployment environment.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Field label="Environment" value={config.environment ?? "not set"} />
          <Field
            label="Max feeds"
            value={formatNumber(config.maxFeedsPerInstance)}
          />
          <Field label="Better Auth URL" value={config.betterAuthUrl} mono />
          <Field
            label="SLO fallback"
            value={formatDuration(config.stalenessFallbackMs)}
          />
        </dl>
      </CardContent>
    </Card>
  );
}

function BuildCard({ build }: { build: BuildInfoDto }) {
  const url = safeExternalUrl(build.url);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Deployed build</CardTitle>
        <CardDescription>
          Reported by the deploy workflow; absent values mean the build metadata
          is not exposed in this environment.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Field
            label="Commit"
            value={build.commitSha ?? "not reported"}
            mono
          />
          <Field label="Branch" value={build.branch ?? "not reported"} />
          <Field
            label="Built at"
            value={
              build.builtAt ? formatDateTime(build.builtAt) : "not reported"
            }
          />
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted-foreground">
              Deployment URL
            </dt>
            <dd className="mt-0.5 break-all font-mono text-xs">
              {url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2"
                >
                  {url}
                </a>
              ) : (
                (build.url ?? "not reported")
              )}
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

function TablesCard({ tables }: { tables: TableUsageDto[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tables</CardTitle>
        <CardDescription>
          Items are counted from{" "}
          <code className="font-mono text-xs">item_counters</code> and never
          scanned. Sizes sum stored column payloads, not index overhead.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Table</TableHead>
              <TableHead className="text-right">Rows</TableHead>
              <TableHead className="text-right">Estimated size</TableHead>
              <TableHead>Count source</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tables.map((table) => (
              <TableRow key={table.name}>
                <TableCell className="font-mono text-xs">
                  {table.name}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatNumber(table.count)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {table.estimatedBytes === null
                    ? "not measured"
                    : formatBytes(table.estimatedBytes)}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {table.countSource === "counter"
                    ? "item_counters"
                    : "COUNT(*)"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function SummariesCard({ summaries }: { summaries: SummaryStatsDto }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>AI summaries</CardTitle>
        <CardDescription>
          Generated on demand by readers and cached for seven days; stale rows
          regenerate on the next reader open.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {summaries.total === 0 ? (
          <p className="text-sm text-muted-foreground">
            No AI summaries yet — readers generate one on demand from the
            preview panel.
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-3 gap-3 text-sm">
              <Field label="Total" value={formatNumber(summaries.total)} />
              <Field label="Fresh" value={formatNumber(summaries.fresh)} />
              <Field label="Stale" value={formatNumber(summaries.stale)} />
            </dl>
            <p className="text-xs text-muted-foreground">
              Generated between {formatDateTime(summaries.oldestAt)} and{" "}
              {formatDateTime(summaries.newestAt)}.
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Model</TableHead>
                  <TableHead className="text-right">Summaries</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summaries.models.map((entry) => (
                  <TableRow key={entry.model}>
                    <TableCell className="font-mono text-xs">
                      {entry.model}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatNumber(entry.count)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function BudgetRow({
  label,
  observed,
  reason,
  limit,
}: {
  label: string;
  observed: string | null;
  reason?: string;
  limit: string;
}) {
  return (
    <TableRow>
      <TableCell>{label}</TableCell>
      <TableCell
        className={cn(
          "text-right tabular-nums",
          observed === null && "text-muted-foreground",
        )}
        title={observed === null ? reason : undefined}
      >
        {observed ?? "not available"}
      </TableCell>
      <TableCell className="text-right tabular-nums text-muted-foreground">
        {limit}
      </TableCell>
    </TableRow>
  );
}

function BudgetCard({
  analytics,
  tables,
  budgetAlert,
}: {
  analytics: AnalyticsDto;
  tables: TableUsageDto[];
  budgetAlert: BudgetAlertDto;
}) {
  const usage = analytics.usage;
  const why = (metric: AnalyticsMetric) => analytics.unavailable[metric];
  const observed = (
    metric: AnalyticsMetric,
    format: (value: number) => string,
  ): string | null => {
    const value = usage?.[metric];
    return value != null ? format(value) : null;
  };
  const measuredBytes = tables.reduce(
    (total, table) => total + (table.estimatedBytes ?? 0),
    0,
  );
  const allMeasured = tables.every((table) => table.estimatedBytes !== null);
  const partiallyUnavailable =
    usage !== null && Object.keys(analytics.unavailable).length > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Free-tier budget</CardTitle>
        <CardDescription>
          Limits are from the project plan. Observed values cover the last 24
          hours when Cloudflare analytics is configured. Admins are emailed when
          a resource reaches the alert threshold.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Resource</TableHead>
              <TableHead className="text-right">Observed</TableHead>
              <TableHead className="text-right">Free limit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <BudgetRow
              label="D1 rows read"
              observed={observed("rowsRead", formatNumber)}
              reason={why("rowsRead")}
              limit={formatNumber(FREE_TIER_LIMITS.d1RowsReadPerDay)}
            />
            <BudgetRow
              label="D1 rows written"
              observed={observed("rowsWritten", formatNumber)}
              reason={why("rowsWritten")}
              limit={formatNumber(FREE_TIER_LIMITS.d1RowsWrittenPerDay)}
            />
            <BudgetRow
              label="Queue operations"
              observed={observed("queueOperations", formatNumber)}
              reason={why("queueOperations")}
              limit={formatNumber(FREE_TIER_LIMITS.queueOperationsPerDay)}
            />
            <BudgetRow
              label="Worker requests"
              observed={observed("workerRequests", formatNumber)}
              reason={why("workerRequests")}
              limit={formatNumber(FREE_TIER_LIMITS.workerRequestsPerDay)}
            />
            <BudgetRow
              label="Workers AI neurons"
              observed={observed("aiNeurons", formatNumber)}
              reason={why("aiNeurons")}
              limit={formatNumber(FREE_TIER_LIMITS.aiNeuronsPerDay)}
            />
            <BudgetRow
              label="D1 storage"
              observed={observed("storageBytes", formatBytes)}
              reason={why("storageBytes")}
              limit={formatBytes(FREE_TIER_LIMITS.d1StorageBytes)}
            />
            <BudgetRow
              label="Table payload estimate"
              observed={
                allMeasured
                  ? formatBytes(measuredBytes)
                  : `at least ${formatBytes(measuredBytes)}`
              }
              limit="not a limit"
            />
          </TableBody>
        </Table>

        <BudgetAlertControls thresholdPct={budgetAlert.thresholdPct} />

        {analytics.status === "ok" ? (
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>
              Analytics window: {formatDateTime(analytics.window.since)} —{" "}
              {formatDateTime(analytics.window.until)}.
            </p>
            {partiallyUnavailable ? (
              <p>
                Some values could not be measured; hover a row for the reason.
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {analytics.status === "not_configured"
              ? "Cloudflare analytics is not configured, so row, queue, request, and storage usage are unavailable."
              : `Cloudflare analytics is unavailable: ${
                  analytics.reason ?? "unknown error"
                }.`}{" "}
            Set the optional{" "}
            <code className="font-mono text-xs">CF_ANALYTICS_API_TOKEN</code>{" "}
            secret to populate observed values; see the runbook.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function SloCard({ config }: { config: SystemConfigDto }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Freshness SLOs</CardTitle>
        <CardDescription>
          Maximum time since the last successful refresh before a source is
          stalled.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Source</TableHead>
              <TableHead className="text-right">SLO</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {config.stalenessSlo.map((slo) => (
              <TableRow key={slo.source}>
                <TableCell className="font-mono text-xs">
                  {slo.source}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatDuration(slo.maxStalenessMs)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function BindingRow({
  label,
  status,
}: {
  label: string;
  status: BindingHealthStatus;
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

function BindingsCard({
  bindings,
}: {
  bindings: SystemOverviewDto["bindings"];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Bindings</CardTitle>
        <CardDescription>
          Both databases must answer for reads and feed management to work.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2 text-sm">
          <BindingRow
            label="boring-signal-admin (auth)"
            status={bindings.dbAdmin}
          />
          <BindingRow
            label="boring-signal (feeds & items)"
            status={bindings.dbSignal}
          />
        </ul>
      </CardContent>
    </Card>
  );
}

const THRESHOLD_OPTIONS = Array.from(
  {
    length:
      (MAX_BUDGET_ALERT_THRESHOLD_PCT - MIN_BUDGET_ALERT_THRESHOLD_PCT) /
        BUDGET_ALERT_THRESHOLD_STEP +
      1,
  },
  (_, index) =>
    MIN_BUDGET_ALERT_THRESHOLD_PCT + index * BUDGET_ALERT_THRESHOLD_STEP,
);

function BudgetAlertControls({ thresholdPct }: { thresholdPct: number }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? thresholdPct;

  const save = useMutation({
    mutationFn: (next: number) =>
      apiFetch<BudgetAlertDto>("/system/budget-alert", {
        method: "PUT",
        body: JSON.stringify({ thresholdPct: next }),
      }),
    onSuccess: async (setting) => {
      setDraft(null);
      toast.success(
        `Email alerts set to ${setting.thresholdPct}% of each free-tier limit.`,
      );
      await queryClient.invalidateQueries({ queryKey: ["system"] });
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not save the threshold.")),
  });

  const sendTest = useMutation({
    mutationFn: () =>
      apiFetch<BudgetAlertTestDto>("/system/budget-alert/test", {
        method: "POST",
      }),
    onSuccess: (result) =>
      toast.success(`Sample email sent to ${result.sentTo}.`),
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not send the sample email.")),
  });

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4 sm:flex-row sm:items-end">
      <div className="space-y-2 sm:w-44">
        <Label htmlFor="budget-alert-threshold">Email alert threshold</Label>
        <Select
          id="budget-alert-threshold"
          value={value}
          onChange={(event) => setDraft(Number(event.target.value))}
          disabled={save.isPending}
        >
          {THRESHOLD_OPTIONS.map((pct) => (
            <option key={pct} value={pct}>
              {pct}%
              {pct === DEFAULT_BUDGET_ALERT_THRESHOLD_PCT ? " (default)" : ""}
            </option>
          ))}
        </Select>
      </div>
      <Button
        type="button"
        size="sm"
        onClick={() => save.mutate(value)}
        disabled={draft === null || draft === thresholdPct || save.isPending}
      >
        {save.isPending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : null}
        Save
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => sendTest.mutate()}
        disabled={sendTest.isPending}
      >
        {sendTest.isPending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : null}
        Send test email
      </Button>
      <p className="text-xs text-muted-foreground sm:ml-auto sm:max-w-64">
        Admins are emailed hourly when any budgeted resource reaches this share
        of its free-tier limit.
      </p>
    </div>
  );
}

function apiErrorMessage(error: Error, fallback: string): string {
  return error instanceof ApiError && error.detail ? error.detail : fallback;
}
