import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";

import type { SavedUsageRow } from "@shared/reads";

import { buttonVariants } from "@/components/ui/button";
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
import { formatBytes, formatDateTime } from "@/lib/format";

export function meta() {
  return [{ title: "Saved · Boring Signal Admin" }];
}

export default function Saved() {
  const usage = useQuery({
    queryKey: ["saved"],
    queryFn: () => apiFetch<SavedUsageRow[]>("/saved?limit=50"),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Saved</h1>
          <p className="text-sm text-muted-foreground">
            Read-later archive usage per client key, largest first.
          </p>
        </div>
        <a
          href="/api/saved/export?format=csv"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <Download className="size-4" aria-hidden />
          Export CSV
        </a>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Archive usage</CardTitle>
          <CardDescription>
            Keys are masked. Sizes are the stored article blocks on disk.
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
            <p className="text-sm text-destructive" role="alert">
              Could not load saved usage: {usage.error.message}
            </p>
          ) : usage.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No archived articles yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Key</TableHead>
                  <TableHead>Articles</TableHead>
                  <TableHead>Total bytes</TableHead>
                  <TableHead>Newest archive</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usage.data.map((row) => (
                  <TableRow key={row.maskedKey}>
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
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
