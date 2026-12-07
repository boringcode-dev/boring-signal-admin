import {
  Activity,
  Bookmark,
  FileText,
  History,
  LayoutDashboard,
  Newspaper,
  Rss,
  ServerCog,
  Tags,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [{ to: "/", label: "Dashboard", icon: LayoutDashboard, end: true }],
  },
  {
    label: "Content",
    items: [
      { to: "/feeds", label: "Feeds", icon: Rss },
      { to: "/categories", label: "Categories", icon: Tags },
      { to: "/items", label: "Items", icon: Newspaper },
      { to: "/digests", label: "Digests", icon: FileText },
      { to: "/saved", label: "Saved", icon: Bookmark },
    ],
  },
  {
    label: "Operations",
    items: [
      { to: "/sources", label: "Sources", icon: Activity },
      { to: "/activity", label: "Activity", icon: History },
    ],
  },
  {
    label: "Administration",
    items: [
      { to: "/settings/admins", label: "Admins", icon: Users },
      { to: "/system", label: "System", icon: ServerCog },
    ],
  },
];
