import {
  Activity,
  Bot,
  Building2,
  CreditCard,
  FileText,
  FolderKanban,
  LayoutDashboard,
  LibraryBig,
  MessageSquareText,
  Search,
  Server,
  Settings,
  ShieldAlert,
  Users,
  Wallet,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};

export type NavGroup = {
  label: string;
  items: NavItem[];
};

/**
 * User dashboard nav — grouped into sections so the sidebar can render
 * a `SidebarGroupLabel` between related items. Settings, Plans & billing and Usage
 * live in the user-menu dropdown at the footer, not the main list.
 */
export const userNavGroups: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { href: "/dashboard", label: "Home", icon: LayoutDashboard },
      { href: "/dashboard/documents", label: "Documents", icon: FileText },
      { href: "/dashboard/projects", label: "Projects", icon: FolderKanban },
      { href: "/dashboard/library", label: "Library", icon: LibraryBig },
      { href: "/dashboard/find-papers", label: "Find papers", icon: Search },
      { href: "/dashboard/ai-assistant", label: "AI Chat", icon: Bot },
    ],
  },
];

/**
 * Legacy flat export retained for callers that don't consume the
 * grouped shape. Prefer `userNavGroups` for new code.
 */
export const userNav: NavItem[] = userNavGroups
  .flatMap((g) => g.items)
  .concat([
    {
      href: "/dashboard/subscription",
      label: "Plans & billing",
      icon: CreditCard,
    },
    { href: "/dashboard/usage", label: "Usage", icon: Activity },
    { href: "/dashboard/settings", label: "Settings", icon: Settings },
  ]);

export const adminNavGroups: NavGroup[] = [
  {
    label: "Platform",
    items: [
      { href: "/admin", label: "Overview", icon: LayoutDashboard },
      { href: "/admin/users", label: "Users", icon: Users },
      {
        href: "/admin/organizations",
        label: "Organizations",
        icon: Building2,
      },
      {
        href: "/admin/subscriptions",
        label: "Subscriptions",
        icon: Wallet,
      },
    ],
  },
  {
    label: "Insights",
    items: [
      { href: "/admin/ai-usage", label: "AI Usage", icon: Activity },
      { href: "/admin/documents", label: "Documents", icon: FileText },
      { href: "/admin/research", label: "Research", icon: LibraryBig },
    ],
  },
  {
    label: "Operations",
    items: [
      { href: "/admin/system", label: "System", icon: Server },
      { href: "/admin/security", label: "Security", icon: ShieldAlert },
      { href: "/admin/settings", label: "Settings", icon: MessageSquareText },
    ],
  },
];

export const adminNav: NavItem[] = adminNavGroups.flatMap((g) => g.items);
