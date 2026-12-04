import { useQuery } from "@tanstack/react-query";

import type { AuditLogResponse } from "@shared/audit";

import { Badge } from "@/components/ui/badge";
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

export function meta() {
  return [{ title: "Activity · Boring Signal Admin" }];
}

export default function Activity() {
  const audit = useQuery({
    queryKey: ["audit"],
    queryFn: () => apiFetch<AuditLogResponse>("/audit?limit=100"),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Activity</h1>
        <p className="text-sm text-muted-foreground">
          Append-only log of admin mutations, newest first.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Audit log</CardTitle>
          <CardDescription>
            Feed changes and manual refreshes, with the acting admin and target.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {audit.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : audit.isError ? (
            <p className="text-sm text-destructive" role="alert">
              Could not load the audit log: {audit.error.message}
            </p>
          ) : audit.data.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No admin activity recorded yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Target</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {audit.data.entries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatDateTime(entry.createdAt)}
                    </TableCell>
                    <TableCell
                      className="max-w-64 truncate"
                      title={entry.actorEmail}
                    >
                      {entry.actorEmail}
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{entry.action}</Badge>
                    </TableCell>
                    <TableCell className="max-w-64 truncate font-mono text-xs">
                      {entry.target ?? "—"}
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
