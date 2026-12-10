import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";

import type { AuditLogResponse } from "@shared/audit";

import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageHeader } from "@/components/page-header";
import {
  BarBreakdown,
  QuickStats,
  QuickStatsSkeleton,
} from "@/components/quick-stats";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
  "category.create": "Category created",
  "category.rename": "Category renamed",
  "category.reorder": "Categories reordered",
  "category.remove": "Category removed",
  "category.assign": "Categories assigned",
  "admin.invite": "Admin invited",
  "admin.role": "Role changed",
  "admin.ban": "Admin banned",
  "admin.unban": "Admin unbanned",
  "admin.session_revoke": "Session revoked",
  "admin.session_revoke_all": "Sessions revoked",
  "saved.purge": "Archive purged",
  "saved.retention_run": "Retention run",
  refresh: "Manual refresh",
};

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export function meta() {
  return [{ title: "Activity · signal. Admin" }];
}

interface FilterDraft {
  action: string;
  actor: string;
  q: string;
  from: string;
  to: string;
}

const EMPTY_FILTERS: FilterDraft = {
  action: "",
  actor: "",
  q: "",
  from: "",
  to: "",
};

function readFilters(searchParams: URLSearchParams): FilterDraft {
  return {
    action: searchParams.get("action") ?? "",
    actor: searchParams.get("actor") ?? "",
    q: searchParams.get("q") ?? "",
    from: searchParams.get("from") ?? "",
    to: searchParams.get("to") ?? "",
  };
}

function hasFilters(filters: FilterDraft): boolean {
  return Boolean(
    filters.action || filters.actor || filters.q || filters.from || filters.to,
  );
}

export default function Activity() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = readFilters(searchParams);
  const filtered = hasFilters(filters);

  const audit = useQuery({
    queryKey: [
      "audit",
      filters.action,
      filters.actor,
      filters.q,
      filters.from,
      filters.to,
    ],
    queryFn: () => {
      const params = new URLSearchParams({ limit: "100" });
      if (filters.action) params.set("action", filters.action);
      if (filters.actor) params.set("actor", filters.actor);
      if (filters.q) params.set("q", filters.q);
      if (filters.from) params.set("from", filters.from);
      if (filters.to) params.set("to", filters.to);
      return apiFetch<AuditLogResponse>(`/audit?${params.toString()}`);
    },
  });

  const entries = useMemo(() => audit.data?.entries ?? [], [audit.data]);
  const actions = useMemo(() => {
    // One option per label: feed.delete and feed.remove both read
    // "Feed removed", and the first (current) action wins.
    const byLabel = new Map<string, string>();
    for (const action of Object.keys(ACTION_LABELS)) {
      const label = actionLabel(action);
      if (!byLabel.has(label)) byLabel.set(label, action);
    }
    for (const entry of entries) {
      const label = actionLabel(entry.action);
      if (!byLabel.has(label)) byLabel.set(label, entry.action);
    }
    return [...byLabel.values()].sort((a, b) =>
      actionLabel(a).localeCompare(actionLabel(b)),
    );
  }, [entries]);

  const actionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      counts.set(entry.action, (counts.get(entry.action) ?? 0) + 1);
    }
    return counts;
  }, [entries]);
  const actorCount = useMemo(
    () => new Set(entries.map((entry) => entry.actorEmail)).size,
    [entries],
  );
  const newest = entries[0];

  function applyFilters(next: FilterDraft) {
    const params = new URLSearchParams();
    if (next.action) params.set("action", next.action);
    if (next.actor) params.set("actor", next.actor);
    if (next.q) params.set("q", next.q);
    if (next.from) params.set("from", next.from);
    if (next.to) params.set("to", next.to);
    setSearchParams(params);
  }

  function clearFilters() {
    setSearchParams({});
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity"
        description="Append-only log of admin mutations, newest first."
        actions={
          <Badge variant={filtered ? "warning" : "secondary"}>
            {audit.isPending
              ? "Loading…"
              : `${entries.length}${filtered ? " matching" : " latest"}`}
          </Badge>
        }
      />

      {audit.isPending ? (
        <QuickStatsSkeleton />
      ) : (
        <QuickStats
          stats={[
            {
              label: "Matching entries",
              value: entries.length,
              hint: filtered ? "filters applied" : "latest 100",
            },
            { label: "Actions", value: actionCounts.size },
            { label: "Actors", value: actorCount },
            {
              label: "Newest action",
              value: newest ? actionLabel(newest.action) : "—",
              hint: newest ? formatDateTime(newest.createdAt) : undefined,
            },
          ]}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Quick report</CardTitle>
          <CardDescription>
            What the matching entries consist of.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BarBreakdown
            title="Entries by action"
            items={[...actionCounts].map(([action, value]) => ({
              label: actionLabel(action),
              value,
            }))}
            emptyLabel="No entries match these filters."
            limit={10}
          />
        </CardContent>
      </Card>

      <div className="rounded-xl border bg-card p-4 shadow-sm">
        <FilterForm
          key={searchParams.toString()}
          initial={filters}
          actions={actions}
          busy={audit.isFetching}
          onApply={applyFilters}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Audit log</CardTitle>
          <CardDescription>
            Feed changes, category edits, refreshes, and admin actions with the
            acting admin and target. Showing up to 100 matching rows.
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
          ) : entries.length === 0 && !filtered ? (
            <EmptyState
              icon={History}
              title="No admin activity yet"
              description="Feed changes, refreshes, and admin actions are recorded here."
            />
          ) : entries.length === 0 ? (
            <EmptyState
              icon={History}
              title="No activity matches these filters"
              description="Try a wider date range or clear the actor and search fields."
              action={
                <Button variant="outline" size="sm" onClick={clearFilters}>
                  Clear filters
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
                {entries.map((entry) => (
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

function FilterForm({
  initial,
  actions,
  busy,
  onApply,
}: {
  initial: FilterDraft;
  actions: string[];
  busy: boolean;
  onApply: (draft: FilterDraft) => void;
}) {
  const [action, setAction] = useState(initial.action);
  const [actor, setActor] = useState(initial.actor);
  const [q, setQ] = useState(initial.q);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);

  const selectedActionMissing = action !== "" && !actions.includes(action);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onApply({ action, actor: actor.trim(), q: q.trim(), from, to });
  }

  function onReset() {
    setAction("");
    setActor("");
    setQ("");
    setFrom("");
    setTo("");
    onApply(EMPTY_FILTERS);
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5 xl:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="audit-action">Action</Label>
          <Select
            id="audit-action"
            value={action}
            onChange={(event) => setAction(event.target.value)}
          >
            <option value="">All actions</option>
            {selectedActionMissing ? (
              <option value={action}>{actionLabel(action)}</option>
            ) : null}
            {actions.map((value) => (
              <option key={value} value={value}>
                {actionLabel(value)}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="audit-actor">Actor</Label>
          <Input
            id="audit-actor"
            type="search"
            value={actor}
            onChange={(event) => setActor(event.target.value)}
            placeholder="admin@example.com"
            maxLength={120}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="audit-search">Search</Label>
          <Input
            id="audit-search"
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Target, action, or actor"
            maxLength={120}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="audit-from">From</Label>
          <Input
            id="audit-from"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(event) => setFrom(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="audit-to">To</Label>
          <Input
            id="audit-to"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy}>
          Apply
        </Button>
        <Button type="button" variant="ghost" onClick={onReset} disabled={busy}>
          Reset
        </Button>
      </div>
    </form>
  );
}
