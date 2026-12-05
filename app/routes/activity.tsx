import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useMemo, useState } from "react";

import type { AuditLogResponse } from "@shared/audit";

import { EmptyState } from "@/components/empty-state";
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
import { apiFetch } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

const ACTION_LABELS: Record<string, string> = {
  "feed.add": "Feed added",
  "feed.update": "Feed updated",
  "feed.toggle": "Feed toggled",
  "feed.reorder": "Feeds reordered",
  "feed.pause": "Feed paused",
  "feed.enable": "Feed enabled",
  "feed.remove": "Feed removed",
  "feed.delete": "Feed removed",
  "feed.opml_import": "OPML imported",
  "admin.invite": "Admin invited",
  "admin.role": "Role changed",
  "admin.ban": "Admin banned",
  "admin.unban": "Admin unbanned",
  "admin.session_revoke": "Session revoked",
  "admin.session_revoke_all": "Sessions revoked",
  refresh: "Manual refresh",
};

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export function meta() {
  return [{ title: "Activity · signal. Admin" }];
}

export default function Activity() {
  const audit = useQuery({
    queryKey: ["audit"],
    queryFn: () => apiFetch<AuditLogResponse>("/audit?limit=100"),
  });
  const [action, setAction] = useState("all");

  const entries = useMemo(() => audit.data?.entries ?? [], [audit.data]);
  const actions = useMemo(
    () => [...new Set(entries.map((entry) => entry.action))].sort(),
    [entries],
  );
  const visible =
    action === "all"
      ? entries
      : entries.filter((entry) => entry.action === action);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity"
        description="Append-only log of admin mutations, newest first."
        actions={
          entries.length > 0 ? (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="whitespace-nowrap">Action</span>
              <Select
                value={action}
                onChange={(event) => setAction(event.target.value)}
                className="w-44"
              >
                <option value="all">All actions</option>
                {actions.map((value) => (
                  <option key={value} value={value}>
                    {actionLabel(value)}
                  </option>
                ))}
              </Select>
            </label>
          ) : null
        }
      />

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
            <ErrorState
              message={`Could not load the audit log: ${audit.error.message}`}
              onRetry={() => void audit.refetch()}
            />
          ) : entries.length === 0 ? (
            <EmptyState
              icon={History}
              title="No admin activity yet"
              description="Feed changes, refreshes, and admin actions are recorded here."
            />
          ) : visible.length === 0 ? (
            <EmptyState
              icon={History}
              title="No activity for this action"
              description="Pick another action or show the full log."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setAction("all")}
                >
                  Show all activity
                </Button>
              }
            />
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
                {visible.map((entry) => (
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
                      <Badge variant="secondary" title={entry.action}>
                        {actionLabel(entry.action)}
                      </Badge>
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
