import {
  Activity,
  BarChart3,
  BookMarked,
  Bot,
  Building2,
  CreditCard,
  FileText,
  FolderKanban,
  LayoutDashboard,
  LibraryBig,
  MessageSquareText,
  Puzzle,
  Search,
  Server,
  Settings,
  ShieldAlert,
  Sparkles,
  UsersRound,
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
 * a `SidebarGroupLabel` between related items. Settings + Subscription
 * live in the user-menu dropdown at the footer, not the main list.
 */
export const userNavGroups: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/dashboard/workspace", label: "Writing", icon: Sparkles },
      { href: "/dashboard/projects", label: "Projects", icon: FolderKanban },
      { href: "/dashboard/documents", label: "Documents", icon: FileText },
      { href: "/dashboard/team", label: "Team", icon: UsersRound },
      { href: "/dashboard/ai-assistant", label: "AI Assistant", icon: Bot },
    ],
  },
  {
    label: "Research",
    items: [
      { href: "/dashboard/research", label: "Sources", icon: Search },
      { href: "/dashboard/citations", label: "Citations", icon: BookMarked },
      {
        href: "/dashboard/analytics",
        label: "Analytics",
        icon: BarChart3,
      },
    ],
  },
  {
    label: "Setup",
    items: [
      {
        href: "/dashboard/organization",
        label: "Organization",
        icon: Building2,
      },
      { href: "/dashboard/extension", label: "Extension", icon: Puzzle },
    ],
  },
];

/**
 * Legacy flat export retained for callers that don't consume the
 * grouped shape. Prefer `userNavGroups` for new code.
 */
export const userNav: NavItem[] = userNavGroups.flatMap((g) => g.items).concat([
  { href: "/dashboard/subscription", label: "Subscription", icon: CreditCard },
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
