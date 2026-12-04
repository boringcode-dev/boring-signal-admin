import {
  Activity,
  Bookmark,
  FileText,
  History,
  LayoutDashboard,
  Newspaper,
  Rss,
  ServerCog,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/sources", label: "Sources", icon: Activity },
  { to: "/feeds", label: "Feeds", icon: Rss },
  { to: "/items", label: "Items", icon: Newspaper },
  { to: "/digests", label: "Digests", icon: FileText },
  { to: "/saved", label: "Saved", icon: Bookmark },
  { to: "/activity", label: "Activity", icon: History },
  { to: "/settings/admins", label: "Admins", icon: Users },
  { to: "/system", label: "System", icon: ServerCog },
];
