"use client";

import { api } from "@convex/_generated/api";
import { useAuthActions } from "@convex-dev/auth/react";
import { useMutation, useQuery } from "convex/react";
import { LogOut, ShieldCheck } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { WorkspaceSwitcher } from "@/components/nav/workspace-switcher";
import { Button } from "@/components/ui/button";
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
import { adminNav, userNav } from "@/lib/nav-items";
import { cn } from "@/lib/utils";

/**
 * Dashboard sidebar built on the shadcn Sidebar primitive.
 *
 * - `collapsible="icon"` — desktop sidebar shrinks to a strip of icons.
 * - Mobile automatically switches to a Sheet (via the primitive) so
 *   we don't need to hand-roll the drawer any more.
 * - `SidebarMenuButton tooltip=...` shows a tooltip when collapsed so
 *   navigation labels stay reachable at the icon strip width.
 */
type Props = {
  section: "user" | "admin";
};

export function AppSidebar({ section }: Props) {
  const items = section === "admin" ? adminNav : userNav;
  const pathname = usePathname();
  const homeHref = section === "admin" ? "/admin" : "/dashboard";
  const oppositeHref =
    section === "admin" ? "/dashboard?stay=1" : "/admin";
  const oppositeLabel = section === "admin" ? "Writer view" : "Admin";
  const isAdmin = useQuery(api.admin.isCurrentUserAdmin);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <Link
          href={homeHref}
          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-semibold tracking-tight text-sidebar-foreground group-data-[collapsible=icon]:justify-center"
        >
          <Image
            src="/logo.png"
            alt="SomVerba"
            width={32}
            height={32}
            className="size-8 shrink-0 rounded-lg object-cover"
          />
          <span className="truncate group-data-[collapsible=icon]:hidden">
            SomVerba <span className="font-normal text-primary">AI</span>
          </span>
        </Link>
        {section === "user" && (
          <div className="group-data-[collapsible=icon]:hidden">
            <WorkspaceSwitcher />
          </div>
        )}
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>
            {section === "admin" ? "Admin platform" : "Workspace"}
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {items.map((item) => {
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
      </SidebarContent>
      <SidebarFooter>
        {isAdmin && (
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                asChild
                tooltip={`Switch to ${oppositeLabel}`}
                className="border border-primary/30 bg-primary/10 text-primary hover:bg-primary/15 data-[active=true]:bg-primary/15"
              >
                <Link href={oppositeHref}>
                  <ShieldCheck />
                  <span>Switch to {oppositeLabel}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
        <UserBadge />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function UserBadge() {
  const user = useQuery(api.users.currentUser);
  const { signOut } = useAuthActions();
  const router = useRouter();
  const revokeAllExtensionTokens = useMutation(
    api.extension.revokeAllForCurrentUser,
  );
  const { state } = useSidebar();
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

  const initial = (user?.name?.[0] ?? user?.email?.[0] ?? "?").toUpperCase();

  if (state === "collapsed") {
    // Collapsed strip: just the sign-out icon so the footer doesn't
    // spill over. The avatar reappears when the sidebar expands.
    return (
      <div className="flex items-center justify-center py-1">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onSignOut}
          disabled={signingOut}
          aria-label="Sign out"
          title="Sign out"
        >
          <LogOut />
        </Button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg bg-background/60 p-2",
      )}
    >
      <div className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/15 text-sm font-semibold text-primary">
        {initial}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">
          {user?.name ?? "Signed in"}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {user?.email ?? ""}
        </p>
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onSignOut}
        disabled={signingOut}
        aria-label="Sign out"
        title="Sign out"
      >
        <LogOut />
      </Button>
    </div>
  );
}
