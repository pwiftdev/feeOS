import { BookOpen, Compass, History, LayoutDashboard, Settings, Workflow, type LucideIcon } from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Workspace",
    items: [
      { href: "/app", label: "Overview", icon: LayoutDashboard },
      { href: "/flow", label: "Flow Studio", icon: Workflow },
      { href: "/activity", label: "Activity", icon: History },
    ],
  },
  {
    group: "Discover",
    items: [{ href: "/explorer", label: "Explorer", icon: Compass }],
  },
];

export const NAV_BOTTOM: NavItem[] = [
  { href: "/docs", label: "How it works", icon: BookOpen },
  { href: "/settings", label: "Settings", icon: Settings },
];

export const ALL_NAV = [...NAV.flatMap((g) => g.items), ...NAV_BOTTOM];

export function labelFor(pathname: string) {
  if (pathname === "/app") return "Overview";
  return ALL_NAV.filter((n) => n.href !== "/app").find((n) => pathname.startsWith(n.href))?.label ?? "";
}
