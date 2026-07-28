"use client";

import { api } from "@convex/_generated/api";
import { useAuthActions } from "@convex-dev/auth/react";
import { useMutation, useQuery } from "convex/react";
import {
  ChevronsUpDown,
  CreditCard,
  LogOut,
  Settings,
  ShieldCheck,
  Sparkles as SparklesIcon,
  UserRound,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { WorkspaceSwitcher } from "@/components/nav/workspace-switcher";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { adminNavGroups, userNavGroups } from "@/lib/nav-items";

/**
 * Dashboard sidebar built on the shadcn Sidebar primitive.
 *
 * Structure:
 *   - Header — brand link + WorkspaceSwitcher (user section only)
 *   - Content — nav grouped into labelled sections (Workspace /
 *     Research / Setup for users; Platform / Insights / Operations
 *     for admins). SidebarGroupLabel hides when the sidebar is
 *     collapsed to icons so the strip stays compact.
 *   - Footer — user menu (avatar + name/email + chevron) → dropdown
 *     with Settings, Subscription, admin toggle, and Sign out.
 */
type Props = {
  section: "user" | "admin";
};

export function AppSidebar({ section }: Props) {
  const pathname = usePathname();
  const groups = section === "admin" ? adminNavGroups : userNavGroups;
  const homeHref = section === "admin" ? "/admin" : "/dashboard";
  const isAdmin = useQuery(api.admin.isCurrentUserAdmin);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              size="lg"
              className="hover:bg-transparent focus-visible:bg-transparent active:bg-transparent"
            >
              <Link href={homeHref}>
                <div className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Image
                    src="/logo.png"
                    alt="SomVerba"
                    width={32}
                    height={32}
                    className="size-8 rounded-lg object-cover"
                  />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold tracking-tight text-foreground">
                    SomVerba <span className="font-normal text-primary">AI</span>
                  </span>
                  <span className="truncate text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                    {section === "admin" ? "Admin console" : "Writing suite"}
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        {section === "user" && <WorkspaceSwitcher />}
      </SidebarHeader>

      <SidebarContent>
        {groups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const active =
                    item.href === homeHref
                      ? pathname === item.href
                      : pathname === item.href ||
                        pathname?.startsWith(`${item.href}/`);
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        tooltip={item.label}
                      >
                        <Link href={item.href}>
                          <item.icon />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <UserMenu section={section} isAdmin={isAdmin ?? false} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function UserMenu({
  section,
  isAdmin,
}: {
  section: "user" | "admin";
  isAdmin: boolean;
}) {
  const user = useQuery(api.users.currentUser);
  const { signOut } = useAuthActions();
  const router = useRouter();
  const revokeAllExtensionTokens = useMutation(
    api.extension.revokeAllForCurrentUser,
  );
  const { isMobile } = useSidebar();
  const [signingOut, setSigningOut] = useState(false);

  const onSignOut = async () => {
    setSigningOut(true);
    try {
      try {
        await revokeAllExtensionTokens();
      } catch {
        /* best-effort */
      }
      await signOut();
      router.replace("/");
    } finally {
      setSigningOut(false);
    }
  };

  const name = user?.name ?? "Signed in";
  const email = user?.email ?? "";
  const initial = (user?.name?.[0] ?? user?.email?.[0] ?? "?").toUpperCase();
  const oppositeHref = section === "admin" ? "/dashboard?stay=1" : "/admin";
  const oppositeLabel =
    section === "admin" ? "Writer view" : "Admin console";

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
              disabled={signingOut}
            >
              <Avatar>
                {user?.image && (
                  <AvatarImage src={user.image} alt={name} />
                )}
                <AvatarFallback>{initial}</AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium text-foreground">
                  {name}
                </span>
                {email && (
                  <span className="truncate text-xs text-muted-foreground">
                    {email}
                  </span>
                )}
              </div>
              <ChevronsUpDown className="ml-auto !size-4 text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-(--radix-dropdown-menu-trigger-width) min-w-60 rounded-lg"
            align="end"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-2 py-2 text-left text-sm">
                <Avatar>
                  {user?.image && (
                    <AvatarImage src={user.image} alt={name} />
                  )}
                  <AvatarFallback>{initial}</AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left leading-tight">
                  <span className="truncate font-medium">{name}</span>
                  {email && (
                    <span className="truncate text-xs text-muted-foreground">
                      {email}
                    </span>
                  )}
                </div>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem asChild>
                <Link href="/dashboard/profile">
                  <UserRound />
                  <span>Profile</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/dashboard/subscription">
                  <CreditCard />
                  <span>Subscription</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/dashboard/settings">
                  <Settings />
                  <span>Settings</span>
                </Link>
              </DropdownMenuItem>
              {isAdmin && (
                <DropdownMenuItem asChild>
                  <Link href={oppositeHref}>
                    {section === "admin" ? <SparklesIcon /> : <ShieldCheck />}
                    <span>{oppositeLabel}</span>
                  </Link>
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => void onSignOut()}
              disabled={signingOut}
            >
              <LogOut />
              <span>{signingOut ? "Signing out…" : "Sign out"}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
