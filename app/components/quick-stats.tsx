// Compact, dependency-free statistics for page summaries. Deliberately not
// Recharts: these render on every page and must not pull the chart bundle.

import { cn } from "@/lib/utils";

export interface QuickStat {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "default" | "success" | "warning";
}

export function QuickStats({
  stats,
  className,
}: {
  stats: QuickStat[];
  className?: string;
}) {
  return (
    <dl className={cn("grid gap-3 sm:grid-cols-2 lg:grid-cols-4", className)}>
      {stats.map((stat) => (
        <div
          key={stat.label}
          className={cn(
            "rounded-xl border bg-card p-4 shadow-sm",
            stat.tone === "warning" &&
              "border-[color-mix(in_oklab,var(--warning)_45%,var(--border))]",
          )}
        >
          <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {stat.label}
          </dt>
          <dd>
            <span
              className={cn(
                "mt-1 block text-2xl font-semibold tabular-nums",
                stat.tone === "warning" &&
                  "text-[color-mix(in_oklab,var(--warning)_75%,black)] dark:text-[var(--warning)]",
                stat.tone === "success" && "text-[var(--success)]",
              )}
            >
              {stat.value}
            </span>
            {stat.hint ? (
              <span
                className="mt-1 block truncate text-xs text-muted-foreground"
                title={stat.hint}
              >
                {stat.hint}
              </span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function QuickStatsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          className="h-[5.25rem] animate-pulse rounded-xl border bg-card p-4 shadow-sm"
        >
          <div className="h-3 w-20 rounded bg-secondary" />
          <div className="mt-2 h-7 w-12 rounded bg-secondary" />
        </div>
      ))}
    </div>
  );
}

export interface BarItem {
  label: string;
  value: number;
  hint?: string;
}

/**
 * Horizontal bars for a categorical breakdown. Every bar is backed by a
 * visible number, so the bar itself is decorative.
 */
export function BarBreakdown({
  title,
  items,
  emptyLabel = "No data yet.",
  formatValue = (value: number) => value.toLocaleString(),
  limit,
}: {
  title: string;
  items: BarItem[];
  emptyLabel?: string;
  formatValue?: (value: number) => string;
  /** Show only the largest N items. */
  limit?: number;
}) {
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const visible = limit ? sorted.slice(0, limit) : sorted;
  const max = visible.reduce(
    (highest, item) => Math.max(highest, item.value),
    0,
  );

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ul className="space-y-1.5">
          {visible.map((item) => (
            <li
              key={item.label}
              className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] items-center gap-2 text-sm"
            >
              <span
                className="truncate text-muted-foreground"
                title={item.hint ?? item.label}
              >
                {item.label}
              </span>
              <span
                className="h-2 overflow-hidden rounded-full bg-secondary"
                aria-hidden
              >
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{
                    width:
                      max > 0
                        ? `${Math.max((item.value / max) * 100, item.value > 0 ? 3 : 0)}%`
                        : "0%",
                  }}
                />
              </span>
              <span className="tabular-nums">{formatValue(item.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export interface SparkPoint {
  label: string;
  value: number;
}

/** A compact time-series column chart; each bar's tooltip carries the exact
 * value. The container's accessible name summarises the window and total. */
export function SparkBars({
  title,
  points,
  formatValue = (value: number) => value.toLocaleString(),
  summary,
}: {
  title: string;
  points: SparkPoint[];
  formatValue?: (value: number) => string;
  summary: string;
}) {
  const max = points.reduce(
    (highest, point) => Math.max(highest, point.value),
    0,
  );

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {points.length === 0 ? (
        <p className="text-sm text-muted-foreground">No data yet.</p>
      ) : (
        <>
          <div
            className="flex h-24 items-end gap-1"
            role="img"
            aria-label={summary}
          >
            {points.map((point) => (
              <span
                key={point.label}
                className={cn(
                  "min-h-0.5 flex-1 rounded-t",
                  point.value > 0 ? "bg-primary/70" : "bg-secondary",
                )}
                style={{
                  height:
                    max > 0 && point.value > 0
                      ? `${Math.max((point.value / max) * 100, 4)}%`
                      : "2px",
                }}
                title={`${point.label}: ${formatValue(point.value)}`}
              />
            ))}
          </div>
          <div className="flex justify-between text-[11px] text-muted-foreground">
            <span>{points[0]?.label}</span>
            <span>{points[points.length - 1]?.label}</span>
          </div>
        </>
      )}
    </section>
  );
}
