import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  UserPlus,
  Users,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import type {
  AdminListResponse,
  AdminRole,
  AdminSessionListResponse,
  AdminUserDto,
  InviteAdminResponse,
  RevokeAllSessionsResponse,
  UpdateAdminResponse,
} from "@shared/admins";
import { ADMIN_ROLES } from "@shared/admins";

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
import { ApiError, apiFetch } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { formatDateTime } from "@/lib/format";

export function meta() {
  return [{ title: "Admins · signal. Admin" }];
}

export default function Admins() {
  const queryClient = useQueryClient();
  const adminsQuery = useQuery({
    queryKey: ["admins"],
    queryFn: () => apiFetch<AdminListResponse>("/admins"),
  });
  const { data: session } = authClient.useSession();
  const currentUserId = session?.user.id;

  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<AdminRole>("admin");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  function invalidateAdmins() {
    return queryClient.invalidateQueries({ queryKey: ["admins"] });
  }

  const invite = useMutation({
    mutationFn: () =>
      apiFetch<InviteAdminResponse>("/admins", {
        method: "POST",
        body: JSON.stringify({
          email,
          role,
          ...(name.trim() ? { name: name.trim() } : {}),
        }),
      }),
    onSuccess: async (result) => {
      if (result.created) {
        toast.success(`Invited ${result.admin.email}`);
      } else {
        toast.info(`${result.admin.email} already exists`);
      }
      setEmail("");
      setName("");
      await invalidateAdmins();
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not invite the address.")),
  });

  const update = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: { role?: AdminRole; banned?: boolean; banReason?: string };
    }) =>
      apiFetch<UpdateAdminResponse>(`/admins/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: async (_result, variables) => {
      if (variables.body.banned === true) {
        toast.success("Admin banned");
      } else if (variables.body.banned === false) {
        toast.success("Admin unbanned");
      } else {
        toast.success("Role updated");
      }
      await invalidateAdmins();
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not update the admin.")),
  });

  const revokeAll = useMutation({
    mutationFn: (id: string) =>
      apiFetch<RevokeAllSessionsResponse>(`/admins/${id}/sessions/revoke-all`, {
        method: "POST",
      }),
    onSuccess: async (_result, id) => {
      toast.success("All sessions revoked");
      await Promise.all([
        invalidateAdmins(),
        queryClient.invalidateQueries({ queryKey: ["admin-sessions", id] }),
      ]);
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not revoke the sessions.")),
  });

  function onSubmitInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    invite.mutate();
  }

  const admins = adminsQuery.data?.admins ?? [];
  const adminRoleCount = admins.filter(
    (admin) => admin.role === "admin",
  ).length;
  const viewerRoleCount = admins.length - adminRoleCount;
  const bannedCount = admins.filter((admin) => admin.banned).length;
  const activeSessions = admins.reduce(
    (total, admin) => total + admin.activeSessionCount,
    0,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admins"
        description="Manage who can sign in, their roles, and their active sessions."
      />

      {adminsQuery.isPending ? (
        <QuickStatsSkeleton />
      ) : (
        <QuickStats
          stats={[
            {
              label: "Accounts",
              value: admins.length,
              hint: "with console access",
            },
            { label: "Admins", value: adminRoleCount },
            {
              label: "Banned",
              value: bannedCount,
              tone: bannedCount > 0 ? "warning" : "default",
            },
            {
              label: "Active sessions",
              value: activeSessions.toLocaleString(),
            },
          ]}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle>Quick report</CardTitle>
          <CardDescription>Role and ban split across accounts.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-2">
          <BarBreakdown
            title="Accounts by role"
            items={[
              { label: "Admins", value: adminRoleCount },
              { label: "Viewers", value: viewerRoleCount },
            ]}
            emptyLabel="No admin accounts yet."
          />
          <BarBreakdown
            title="Accounts by status"
            items={[
              { label: "Active", value: admins.length - bannedCount },
              { label: "Banned", value: bannedCount },
            ]}
            emptyLabel="No admin accounts yet."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Invite an admin</CardTitle>
          <CardDescription>
            The address must be verified in Cloudflare Email Sending before a
            magic link can be delivered. The invite creates a verified account
            immediately; no email is sent until the address requests a link.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={onSubmitInvite}
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="flex-1 space-y-2">
              <Label htmlFor="admin-email">Email</Label>
              <Input
                id="admin-email"
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="person@example.com"
                disabled={invite.isPending}
              />
            </div>
            <div className="space-y-2 sm:w-48">
              <Label htmlFor="admin-name">Name (optional)</Label>
              <Input
                id="admin-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Ada Lovelace"
                disabled={invite.isPending}
              />
            </div>
            <div className="space-y-2 sm:w-32">
              <Label htmlFor="admin-role">Role</Label>
              <Select
                id="admin-role"
                value={role}
                onChange={(event) => setRole(event.target.value as AdminRole)}
                disabled={invite.isPending}
              >
                {ADMIN_ROLES.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </div>
            <Button
              type="submit"
              disabled={invite.isPending || email.trim() === ""}
            >
              {invite.isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <UserPlus className="size-4" aria-hidden />
              )}
              Invite
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Admin accounts</CardTitle>
          <CardDescription>
            Last sign-in and IP come from the newest session. Session tokens are
            never exposed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {adminsQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : adminsQuery.isError ? (
            <ErrorState
              message={`Could not load admins: ${adminsQuery.error.message}`}
              onRetry={() => void adminsQuery.refetch()}
            />
          ) : admins.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No admin accounts"
              description="Invite an admin above to grant console access."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Last sign-in</TableHead>
                  <TableHead>Last IP</TableHead>
                  <TableHead>Sessions</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {admins.map((admin) => (
                  <AdminRow
                    key={admin.id}
                    admin={admin}
                    isSelf={admin.id === currentUserId}
                    expanded={expandedId === admin.id}
                    busy={update.isPending || revokeAll.isPending}
                    onToggle={() =>
                      setExpandedId(expandedId === admin.id ? null : admin.id)
                    }
                    onRole={() =>
                      update.mutate({
                        id: admin.id,
                        body: {
                          role: admin.role === "admin" ? "user" : "admin",
                        },
                      })
                    }
                    onBan={() =>
                      update.mutate({
                        id: admin.id,
                        body: admin.banned
                          ? { banned: false }
                          : {
                              banned: true,
                              banReason: "Banned from the admin console",
                            },
                      })
                    }
                    onRevokeAll={() => revokeAll.mutate(admin.id)}
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function AdminRow({
  admin,
  isSelf,
  expanded,
  busy,
  onToggle,
  onRole,
  onBan,
  onRevokeAll,
}: {
  admin: AdminUserDto;
  isSelf: boolean;
  expanded: boolean;
  busy: boolean;
  onToggle: () => void;
  onRole: () => void;
  onBan: () => void;
  onRevokeAll: () => void;
}) {
  const demotingSelf = isSelf && admin.role === "admin";

  return (
    <>
      <TableRow>
        <TableCell>
          <div className="max-w-64">
            <p className="truncate font-medium" title={admin.email}>
              {admin.email}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {admin.name}
              {isSelf ? " · you" : ""}
            </p>
          </div>
        </TableCell>
        <TableCell>
          <Badge variant={admin.role === "admin" ? "default" : "secondary"}>
            {admin.role}
          </Badge>
        </TableCell>
        <TableCell>
          {admin.banned ? (
            <Badge variant="destructive" title={admin.banReason ?? undefined}>
              Banned
            </Badge>
          ) : (
            <Badge variant="success">Active</Badge>
          )}
        </TableCell>
        <TableCell className="whitespace-nowrap text-muted-foreground">
          {formatDateTime(admin.createdAt)}
        </TableCell>
        <TableCell className="whitespace-nowrap text-muted-foreground">
          {formatDateTime(admin.lastSignInAt)}
        </TableCell>
        <TableCell
          className="max-w-40 truncate whitespace-nowrap font-mono text-xs text-muted-foreground"
          title={admin.lastIp ?? undefined}
        >
          {admin.lastIp ?? "—"}
        </TableCell>
        <TableCell>
          <Button size="sm" variant="ghost" onClick={onToggle}>
            {expanded ? (
              <ChevronDown className="size-4" aria-hidden />
            ) : (
              <ChevronRight className="size-4" aria-hidden />
            )}
            {admin.activeSessionCount}
          </Button>
        </TableCell>
        <TableCell>
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={onRole}
              disabled={busy || demotingSelf}
              title={demotingSelf ? "You cannot demote yourself" : undefined}
            >
              {admin.role === "admin" ? "Demote" : "Promote"}
            </Button>
            <Button
              size="sm"
              variant={admin.banned ? "outline" : "destructive"}
              onClick={onBan}
              disabled={busy || (isSelf && !admin.banned)}
            >
              {admin.banned ? "Unban" : "Ban"}
            </Button>
          </div>
        </TableCell>
      </TableRow>
      {expanded ? (
        <TableRow>
          <TableCell colSpan={8} className="bg-muted/30">
            <AdminSessions
              admin={admin}
              busy={busy}
              onRevokeAll={onRevokeAll}
            />
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}

function AdminSessions({
  admin,
  busy,
  onRevokeAll,
}: {
  admin: AdminUserDto;
  busy: boolean;
  onRevokeAll: () => void;
}) {
  const queryClient = useQueryClient();
  const sessionsQuery = useQuery({
    queryKey: ["admin-sessions", admin.id],
    queryFn: () =>
      apiFetch<AdminSessionListResponse>(`/admins/${admin.id}/sessions`),
  });

  const revoke = useMutation({
    mutationFn: (sessionId: string) =>
      apiFetch<void>(`/admins/${admin.id}/sessions/${sessionId}`, {
        method: "DELETE",
      }),
    onSuccess: async () => {
      toast.success("Session revoked");
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["admin-sessions", admin.id],
        }),
        queryClient.invalidateQueries({ queryKey: ["admins"] }),
      ]);
    },
    onError: (error) =>
      toast.error(errorMessage(error, "Could not revoke the session.")),
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Active and expired sessions</p>
        <Button
          size="sm"
          variant="destructive"
          onClick={onRevokeAll}
          disabled={busy || admin.activeSessionCount === 0}
        >
          Revoke all sessions
        </Button>
      </div>

      {sessionsQuery.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : sessionsQuery.isError ? (
        <p className="text-sm text-destructive" role="alert">
          Could not load sessions: {sessionsQuery.error.message}
        </p>
      ) : sessionsQuery.data.sessions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sessions.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Created</TableHead>
              <TableHead>Expires</TableHead>
              <TableHead>IP</TableHead>
              <TableHead>User agent</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sessionsQuery.data.sessions.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {formatDateTime(item.createdAt)}
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {formatDateTime(item.expiresAt)}
                </TableCell>
                <TableCell
                  className="max-w-40 truncate whitespace-nowrap font-mono text-xs"
                  title={item.ipAddress ?? undefined}
                >
                  {item.ipAddress ?? "—"}
                </TableCell>
                <TableCell
                  className="max-w-72 truncate text-xs text-muted-foreground"
                  title={item.userAgent ?? undefined}
                >
                  {item.userAgent ?? "—"}
                </TableCell>
                <TableCell>
                  <Badge variant={item.active ? "success" : "secondary"}>
                    {item.active ? "Active" : "Expired"}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => revoke.mutate(item.id)}
                    disabled={revoke.isPending}
                  >
                    Revoke
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? (error.detail ?? error.message) : fallback;
}
