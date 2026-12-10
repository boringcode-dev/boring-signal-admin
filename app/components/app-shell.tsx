import { LogOut, Menu } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router";

import type { SessionUser } from "@shared/contracts";

import { AppControls, ConnectionBanner } from "@/components/app-status";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  useAppUpdate,
  useInstallPrompt,
  useOnlineStatus,
} from "@/lib/app-status";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { NAV_GROUPS, type NavGroup } from "@/lib/navigation";
import { cn } from "@/lib/utils";

export function AppShell({
  user,
  onSignOut,
  children,
}: {
  user: SessionUser;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const online = useOnlineStatus();
  const update = useAppUpdate();
  const install = useInstallPrompt();

  return (
    <div className="min-h-screen md:flex">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-card/95 px-4 py-2.5 backdrop-blur md:hidden">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setMenuOpen(true)}
          aria-label="Open navigation"
        >
          <Menu className="size-5" aria-hidden />
        </Button>
        <Brand />
        <ThemeToggle />
      </header>

      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r bg-card md:flex">
        <div className="flex items-center justify-between px-5 py-4">
          <Brand />
          <ThemeToggle />
        </div>
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
          {NAV_GROUPS.map((group) => (
            <NavGroupSection key={group.label} group={group} />
          ))}
        </nav>
        <AppControls
          online={online}
          canInstall={install.canInstall}
          onInstall={() => void install.install()}
          updateAvailable={update.available}
          onUpdate={update.apply}
        />
        <div className="border-t p-3">
          <UserRow user={user} onSignOut={onSignOut} />
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <main className="mx-auto w-full max-w-[1400px] p-5 md:p-8">
          <ConnectionBanner
            online={online}
            updateAvailable={update.available}
            onUpdate={update.apply}
          />
          {children}
        </main>
      </div>

      <Sheet
        open={menuOpen}
        onOpenChange={setMenuOpen}
        title="Navigation"
        className="max-w-xs"
      >
        <nav className="space-y-5">
          {NAV_GROUPS.map((group) => (
            <NavGroupSection
              key={group.label}
              group={group}
              onNavigate={() => setMenuOpen(false)}
            />
          ))}
        </nav>
        <AppControls
          online={online}
          canInstall={install.canInstall}
          onInstall={() => void install.install()}
          updateAvailable={update.available}
          onUpdate={update.apply}
        />
        <div className="px-3 pb-3 pt-2">
          <UserRow user={user} onSignOut={onSignOut} />
        </div>
      </Sheet>
    </div>
  );
}

function Brand() {
  return (
    <Link to="/" className="flex items-center gap-2">
      <img src="/favicon.svg" alt="" className="size-7" />
      <span className="text-sm font-semibold tracking-tight">
        signal<span className="text-muted-foreground">. Admin</span>
      </span>
    </Link>
  );
}

function NavGroupSection({
  group,
  onNavigate,
}: {
  group: NavGroup;
  onNavigate?: () => void;
}) {
  return (
    <div className="space-y-1">
      <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
        {group.label}
      </p>
      {group.items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          prefetch="intent"
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              isActive
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )
          }
        >
          <item.icon className="size-4 shrink-0" aria-hidden />
          {item.label}
        </NavLink>
      ))}
    </div>
  );
}

function UserRow({
  user,
  onSignOut,
}: {
  user: SessionUser;
  onSignOut: () => void;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg px-2 py-1.5">
      <span
        className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold uppercase text-secondary-foreground"
        aria-hidden
      >
        {initials(user)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={user.name}>
          {user.name}
        </p>
        <p
          className="truncate text-xs text-muted-foreground"
          title={user.email}
        >
          {user.email}
        </p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        onClick={onSignOut}
        aria-label="Sign out"
        title="Sign out"
      >
        <LogOut className="size-4" aria-hidden />
      </Button>
    </div>
  );
}

function initials(user: SessionUser): string {
  const fromName = user.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("");
  if (fromName) return fromName;
  return user.email.slice(0, 2);
}
