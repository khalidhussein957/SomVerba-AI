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
  Users,
  Wallet,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};

export const userNav: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/dashboard/workspace", label: "Writing Workspace", icon: Sparkles },
  { href: "/dashboard/projects", label: "Projects", icon: FolderKanban },
  { href: "/dashboard/documents", label: "Documents", icon: FileText },
  { href: "/dashboard/research", label: "Research", icon: Search },
  { href: "/dashboard/citations", label: "Citations", icon: BookMarked },
  { href: "/dashboard/ai-assistant", label: "AI Assistant", icon: Bot },
  { href: "/dashboard/analytics", label: "Writing Analytics", icon: BarChart3 },
  { href: "/dashboard/extension", label: "Extension", icon: Puzzle },
  { href: "/dashboard/subscription", label: "Subscription", icon: CreditCard },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

export const adminNav: NavItem[] = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/organizations", label: "Organizations", icon: Building2 },
  { href: "/admin/subscriptions", label: "Subscriptions", icon: Wallet },
  { href: "/admin/ai-usage", label: "AI Usage", icon: Activity },
  { href: "/admin/documents", label: "Documents", icon: FileText },
  { href: "/admin/research", label: "Research", icon: LibraryBig },
  { href: "/admin/system", label: "System", icon: Server },
  { href: "/admin/security", label: "Security", icon: ShieldAlert },
  { href: "/admin/settings", label: "Settings", icon: MessageSquareText },
];
