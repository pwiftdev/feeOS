import {
  LayoutDashboard,
  Workflow,
  Vault,
  Receipt,
  UserRound,
  Zap,
  Plug,
  Compass,
  LayoutTemplate,
  BookOpen,
  Settings,
  Lock,
  type LucideIcon,
} from "lucide-react";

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
      { href: "/flow-studio", label: "Flow Studio", icon: Workflow },
      { href: "/vaults", label: "Vaults", icon: Vault },
      { href: "/transactions", label: "Transactions", icon: Receipt },
    ],
  },
  {
    group: "Management",
    items: [
      { href: "/recipients", label: "Recipients", icon: UserRound },
      { href: "/automations", label: "Automations", icon: Zap },
      { href: "/commitments", label: "Commitments", icon: Lock },
      { href: "/integrations", label: "Integrations", icon: Plug },
    ],
  },
  {
    group: "Discover",
    items: [
      { href: "/explorer", label: "Public Explorer", icon: Compass },
      { href: "/templates", label: "Templates", icon: LayoutTemplate },
    ],
  },
];

export const NAV_BOTTOM: NavItem[] = [
  { href: "/docs", label: "Documentation", icon: BookOpen },
  { href: "/settings", label: "Settings", icon: Settings },
];

export const ALL_NAV = [...NAV.flatMap((g) => g.items), ...NAV_BOTTOM];

export function labelFor(pathname: string) {
  if (pathname === "/app") return "Overview";
  const m = ALL_NAV.filter((n) => n.href !== "/app").find((n) => pathname.startsWith(n.href));
  return m?.label ?? "";
}
