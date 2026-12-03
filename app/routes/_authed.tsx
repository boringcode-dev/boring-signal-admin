import { useEffect } from "react";
import { Outlet, useNavigate } from "react-router";

import { AppShell } from "@/components/app-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { authClient } from "@/lib/auth-client";

/**
 * Client-side session gate. It is a convenience for navigation only — the
 * API rejects unauthenticated or non-admin requests regardless of what the
 * SPA renders.
 */
export default function AuthedLayout() {
  const { data, isPending } = authClient.useSession();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isPending && !data) {
      navigate("/login", { replace: true });
    }
  }, [data, isPending, navigate]);

  if (isPending) {
    return (
      <div className="space-y-4 p-8">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!data) return null;

  if (data.user.role !== "admin") {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-8 text-center">
        <h1 className="text-xl font-semibold">Access denied</h1>
        <p className="text-sm text-muted-foreground">
          This account does not have admin access.
        </p>
      </main>
    );
  }

  return (
    <AppShell
      user={{
        id: data.user.id,
        email: data.user.email,
        name: data.user.name,
        role: "admin",
      }}
      onSignOut={() => {
        void authClient
          .signOut()
          .then(() => navigate("/login", { replace: true }));
      }}
    >
      <Outlet />
    </AppShell>
  );
}
