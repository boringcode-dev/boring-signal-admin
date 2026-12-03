import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, XCircle } from "lucide-react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api";

interface Health {
  ok: boolean;
  bindings: {
    dbAdmin: "ok" | "error";
    dbSignal: "ok" | "error";
  };
}

export function meta() {
  return [{ title: "Dashboard · Boring Signal Admin" }];
}

export default function Dashboard() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => apiFetch<Health>("/health"),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Infrastructure status for the admin.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Bindings</CardTitle>
          <CardDescription>
            Both databases must answer before feed and source screens work.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {health.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-6 w-56" />
              <Skeleton className="h-6 w-56" />
            </div>
          ) : health.isError ? (
            <p className="text-sm text-destructive" role="alert">
              Health check failed: {health.error.message}
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              <BindingRow
                label="boring-signal-admin (auth)"
                status={health.data.bindings.dbAdmin}
              />
              <BindingRow
                label="boring-signal (feeds & items)"
                status={health.data.bindings.dbSignal}
              />
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function BindingRow({
  label,
  status,
}: {
  label: string;
  status: "ok" | "error";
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
