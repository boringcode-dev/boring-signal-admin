import { useQuery } from "@tanstack/react-query";
import { Download, FileText } from "lucide-react";

import type { DigestDto, TrendsDto } from "@shared/reads";

import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageHeader } from "@/components/page-header";
import {
  QuickStats,
  QuickStatsSkeleton,
  SparkBars,
} from "@/components/quick-stats";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

interface DigestParts {
  headline: string | null;
  bullets: string[];
}

/**
 * Narrows the parsed digest body to the fields the UI renders. Upstream text
 * is only ever placed in text nodes, never HTML.
 */
function readDigestBody(body: unknown): DigestParts {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { headline: null, bullets: [] };
  }
  const record = body as Record<string, unknown>;
  const headline =
    typeof record.headline === "string" && record.headline.trim() !== ""
      ? record.headline.trim()
      : null;

  const rawBullets = Array.isArray(record.bullets) ? record.bullets : [];
  const bullets: string[] = [];
  for (const raw of rawBullets) {
    if (typeof raw === "string" && raw.trim() !== "") {
      bullets.push(raw.trim());
      continue;
    }
    if (typeof raw === "object" && raw !== null) {
      const text = (raw as Record<string, unknown>).text;
      if (typeof text === "string" && text.trim() !== "") {
        bullets.push(text.trim());
      }
    }
  }
  return { headline, bullets };
}

function DigestBodyView({ body }: { body: unknown }) {
  if (body === null) {
    return (
      <p className="text-sm text-muted-foreground">No readable digest body.</p>
    );
  }

  const { headline, bullets } = readDigestBody(body);
  if (!headline && bullets.length === 0) {
    return (
      <pre className="whitespace-pre-wrap break-words text-xs text-muted-foreground">
        {JSON.stringify(body, null, 2)}
      </pre>
    );
  }

  return (
    <div className="space-y-2">
      {headline ? <p className="font-medium">{headline}</p> : null}
      {bullets.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {bullets.map((bullet, index) => (
            <li key={index}>{bullet}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function meta() {
  return [{ title: "Digests · signal. Admin" }];
}

export default function Digests() {
  const digests = useQuery({
    queryKey: ["digests"],
    queryFn: () => apiFetch<DigestDto[]>("/digests?limit=25&offset=0"),
  });

  const trends = useQuery({
    queryKey: ["trends", 30],
    queryFn: () => apiFetch<TrendsDto>("/trends?days=30"),
  });

  const loaded = digests.data ?? [];
  const bulletCounts = loaded.map(
    (digest) => readDigestBody(digest.body).bullets.length,
  );
  const averageBullets =
    bulletCounts.length > 0
      ? (
          bulletCounts.reduce((total, count) => total + count, 0) /
          bulletCounts.length
        ).toFixed(1)
      : "—";
  const latest = loaded[0];
  const latestWindowHours = latest
    ? Math.round(
        (Date.parse(latest.windowEnd) - Date.parse(latest.windowStart)) /
          3_600_000,
      )
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Digests"
        description="Generated briefings, newest window first."
        actions={
          <>
            <a
              href="/api/digests/export?format=csv"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Download className="size-4" aria-hidden />
              Export CSV
            </a>
            <a
              href="/api/digests/export?format=json"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Download className="size-4" aria-hidden />
              Export JSON
            </a>
          </>
        }
      />

      {digests.isPending ? (
        <QuickStatsSkeleton />
      ) : (
        <QuickStats
          stats={[
            {
              label: "Briefings loaded",
              value: loaded.length,
              hint: "newest first, up to 25",
            },
            {
              label: "Generated (30 days)",
              value: trends.data?.digestsTotal.toLocaleString() ?? "—",
              hint: "from the trends window",
            },
            {
              label: "Avg bullets",
              value: averageBullets,
              hint: "per briefing on this page",
            },
            {
              label: "Latest window",
              value: latestWindowHours != null ? `${latestWindowHours} h` : "—",
              hint: latest ? formatDateTime(latest.createdAt) : undefined,
            },
          ]}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Quick report</CardTitle>
          <CardDescription>
            Briefing cadence across the last 30 days.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SparkBars
            title="Briefings per day (30 days)"
            points={(trends.data?.digestCadence ?? []).map((day) => ({
              label: day.date,
              value: day.count,
            }))}
            summary={`${trends.data?.digestsTotal.toLocaleString() ?? 0} briefings generated over ${trends.data?.days ?? 30} days`}
          />
        </CardContent>
      </Card>

      {digests.isPending ? (
        <div className="space-y-4">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : digests.isError ? (
        <ErrorState
          message={`Could not load digests: ${digests.error.message}`}
          onRetry={() => void digests.refetch()}
        />
      ) : digests.data.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No digests yet"
          description="Generated briefings appear here once the digest window runs."
        />
      ) : (
        <div className="space-y-4">
          {digests.data.map((digest) => (
            <Card key={digest.id}>
              <CardHeader>
                <CardTitle>
                  {formatDateTime(digest.windowStart)} —{" "}
                  {formatDateTime(digest.windowEnd)}
                </CardTitle>
                <CardDescription>
                  {digest.model} · created {formatDateTime(digest.createdAt)} ·
                  scope {digest.sourceScope}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <DigestBodyView body={digest.body} />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
