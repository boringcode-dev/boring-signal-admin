import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";

import type { DigestDto } from "@shared/reads";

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
  return [{ title: "Digests · Boring Signal Admin" }];
}

export default function Digests() {
  const digests = useQuery({
    queryKey: ["digests"],
    queryFn: () => apiFetch<DigestDto[]>("/digests?limit=25&offset=0"),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Digests</h1>
          <p className="text-sm text-muted-foreground">
            Generated briefings, newest window first.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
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
        </div>
      </div>

      {digests.isPending ? (
        <div className="space-y-4">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : digests.isError ? (
        <p className="text-sm text-destructive" role="alert">
          Could not load digests: {digests.error.message}
        </p>
      ) : digests.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No digests have been generated yet.
        </p>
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
