// Dashboard trend charts. This module imports Recharts, so the dashboard
// loads it with React.lazy: the chart code never ships in the initial bundle.
// It owns its own query and its loading/empty/error states.

import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { StalenessBucket, TrendsDto } from "@shared/reads";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api";

const TREND_DAYS = 30;

const SERIES_COLORS = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#db2777",
  "#7c3aed",
  "#0891b2",
  "#ea580c",
  "#16a34a",
] as const;

const STALENESS_LABELS: Record<StalenessBucket, string> = {
  under_1h: "< 1 h",
  "1_to_6h": "1–6 h",
  "6_to_24h": "6–24 h",
  over_24h: "> 24 h",
  never: "Never",
};

const AXIS_TICK = { fill: "currentColor", fontSize: 11 } as const;

const TOOLTIP_STYLE = {
  background: "var(--color-card)",
  border: "1px solid var(--color-border)",
  borderRadius: "var(--radius-md)",
  color: "var(--color-card-foreground)",
  fontSize: 12,
} as const;

function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length] ?? "#2563eb";
}

function SourceLegend({
  sources,
}: {
  sources: Array<{ source: string; label: string }>;
}) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {sources.map((source, index) => (
        <li key={source.source} className="flex items-center gap-1.5">
          <span
            className="size-2 rounded-full"
            style={{ backgroundColor: seriesColor(index) }}
            aria-hidden
          />
          {source.label}
        </li>
      ))}
    </ul>
  );
}

/** "YYYY-MM-DD" to "MM-DD"; anything unexpected renders empty. */
function formatDayTick(value: unknown): string {
  return typeof value === "string" ? value.slice(5) : "";
}

export default function TrendCharts() {
  const trends = useQuery({
    queryKey: ["trends", TREND_DAYS],
    queryFn: () => apiFetch<TrendsDto>(`/trends?days=${TREND_DAYS}`),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Trends</CardTitle>
        <CardDescription>
          Last {TREND_DAYS} days of ingestion, digest cadence, and source
          freshness.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {trends.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-56 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : trends.isError ? (
          <p className="text-sm text-destructive" role="alert">
            Could not load trends: {trends.error.message}
          </p>
        ) : (
          <TrendBody data={trends.data} />
        )}
      </CardContent>
    </Card>
  );
}

function TrendBody({ data }: { data: TrendsDto }) {
  // Zero-fill every source on every day so lines and stacked areas are
  // continuous instead of gapping on quiet days.
  const chartData: Array<Record<string, string | number>> = data.daily.map(
    (day) => {
      const row: Record<string, string | number> = { date: day.date };
      for (const source of data.sources) {
        row[source.source] = day.bySource[source.source] ?? 0;
      }
      return row;
    },
  );

  const stalenessData = data.staleness.map((bucket) => ({
    bucket: STALENESS_LABELS[bucket.bucket],
    count: bucket.count,
  }));
  const stalenessTotal = stalenessData.reduce(
    (sum, bucket) => sum + bucket.count,
    0,
  );

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h3 className="text-sm font-medium">Items per day</h3>
        {data.itemsTotal === 0 ? (
          <p className="text-sm text-muted-foreground">
            No items were ingested in this window.
          </p>
        ) : (
          <>
            <div className="h-56 w-full text-muted-foreground">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="currentColor"
                    strokeOpacity={0.15}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tickFormatter={formatDayTick}
                    tick={AXIS_TICK}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    width={32}
                    tick={AXIS_TICK}
                    tickLine={false}
                  />
                  <Tooltip
                    labelFormatter={formatDayTick}
                    contentStyle={TOOLTIP_STYLE}
                  />
                  {data.sources.map((source, index) => (
                    <Area
                      key={source.source}
                      type="monotone"
                      dataKey={source.source}
                      name={source.label}
                      stackId="items"
                      stroke={seriesColor(index)}
                      fill={seriesColor(index)}
                      fillOpacity={0.25}
                      strokeWidth={1.5}
                      isAnimationActive={false}
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <SourceLegend sources={data.sources} />
            <p className="text-xs text-muted-foreground">
              {data.itemsTotal.toLocaleString()} items from{" "}
              {data.sources.length} source{data.sources.length === 1 ? "" : "s"}
              .
            </p>
          </>
        )}
      </section>

      <section className="space-y-2 border-t pt-4">
        <h3 className="text-sm font-medium">Digests per day</h3>
        {data.digestsTotal === 0 ? (
          <p className="text-sm text-muted-foreground">
            No digests were generated in this window.
          </p>
        ) : (
          <>
            <div className="h-40 w-full text-muted-foreground">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.digestCadence}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="currentColor"
                    strokeOpacity={0.15}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tickFormatter={formatDayTick}
                    tick={AXIS_TICK}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    width={32}
                    tick={AXIS_TICK}
                    tickLine={false}
                  />
                  <Tooltip
                    labelFormatter={formatDayTick}
                    contentStyle={TOOLTIP_STYLE}
                  />
                  <Bar
                    dataKey="count"
                    name="Digests"
                    fill="#6366f1"
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs text-muted-foreground">
              {data.digestsTotal.toLocaleString()} digest
              {data.digestsTotal === 1 ? "" : "s"} generated.
            </p>
          </>
        )}
      </section>

      <section className="space-y-2 border-t pt-4">
        <h3 className="text-sm font-medium">Source activity</h3>
        {data.sources.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No per-source activity in this window.
          </p>
        ) : (
          <>
            <div className="h-64 w-full text-muted-foreground">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="currentColor"
                    strokeOpacity={0.15}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tickFormatter={formatDayTick}
                    tick={AXIS_TICK}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    width={32}
                    tick={AXIS_TICK}
                    tickLine={false}
                  />
                  <Tooltip
                    labelFormatter={formatDayTick}
                    contentStyle={TOOLTIP_STYLE}
                  />
                  {data.sources.map((source, index) => (
                    <Line
                      key={source.source}
                      type="monotone"
                      dataKey={source.source}
                      name={source.label}
                      stroke={seriesColor(index)}
                      strokeWidth={1.75}
                      dot={false}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {data.sources.map((source, index) => (
                <li key={source.source} className="flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: seriesColor(index) }}
                    aria-hidden
                  />
                  <span className="truncate" title={source.label}>
                    {source.label}
                  </span>
                  <span className="tabular-nums">
                    {source.total.toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="space-y-2 border-t pt-4">
        <h3 className="text-sm font-medium">Source freshness</h3>
        {stalenessTotal === 0 ? (
          <p className="text-sm text-muted-foreground">
            No source health data yet.
          </p>
        ) : (
          <div className="h-40 w-full text-muted-foreground">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={stalenessData}
                layout="vertical"
                margin={{ left: 8, right: 16 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="currentColor"
                  strokeOpacity={0.15}
                  horizontal={false}
                />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={AXIS_TICK}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="bucket"
                  width={64}
                  tick={AXIS_TICK}
                  tickLine={false}
                />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Bar
                  dataKey="count"
                  name="Sources"
                  fill="#10b981"
                  radius={[0, 3, 3, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
    </div>
  );
}
