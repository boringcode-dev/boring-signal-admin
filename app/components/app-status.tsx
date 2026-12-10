// Presentational connection/deployment status for the shell. State lives in
// lib/app-status.ts so this file only exports components.

import { Download, RefreshCw, WifiOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Banner above the page content: offline first, then a live new deploy. */
export function ConnectionBanner({
  online,
  updateAvailable,
  onUpdate,
}: {
  online: boolean;
  updateAvailable: boolean;
  onUpdate: () => void;
}) {
  if (online && !updateAvailable) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "mb-5 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2.5 text-sm",
        online
          ? "border-[color-mix(in_oklab,var(--primary)_30%,var(--border))] bg-accent/40"
          : "border-[color-mix(in_oklab,var(--warning)_45%,var(--border))] bg-[color-mix(in_oklab,var(--warning)_12%,transparent)]",
      )}
    >
      {online ? (
        <RefreshCw className="size-4 shrink-0" aria-hidden />
      ) : (
        <WifiOff
          className="size-4 shrink-0 text-[color-mix(in_oklab,var(--warning)_75%,black)] dark:text-[var(--warning)]"
          aria-hidden
        />
      )}
      <span className="min-w-0 flex-1">
        {online
          ? "A new version of the admin is available."
          : "You're offline. Live data and changes won't work until the connection returns."}
      </span>
      {online ? (
        <Button size="sm" onClick={onUpdate}>
          <RefreshCw className="size-3.5" aria-hidden />
          Update now
        </Button>
      ) : null}
    </div>
  );
}

/** Sidebar/sheet controls: connection state, PWA install, and deploy update. */
export function AppControls({
  online,
  canInstall,
  onInstall,
  updateAvailable,
  onUpdate,
}: {
  online: boolean;
  canInstall: boolean;
  onInstall: () => void;
  updateAvailable: boolean;
  onUpdate: () => void;
}) {
  return (
    <div className="space-y-1.5 border-t px-2 py-2">
      <p className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
        <span
          className={cn(
            "size-2 rounded-full",
            online ? "bg-[var(--success)]" : "bg-destructive",
          )}
          aria-hidden
        />
        {online ? "Online" : "Offline"}
      </p>
      {canInstall ? (
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-start"
          onClick={onInstall}
        >
          <Download className="size-4" aria-hidden />
          Install app
        </Button>
      ) : null}
      {updateAvailable && online ? (
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-start"
          onClick={onUpdate}
        >
          <RefreshCw className="size-4" aria-hidden />
          Update available
        </Button>
      ) : null}
    </div>
  );
}
