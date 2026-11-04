"use client";

import { useUiText } from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/workspace-api";
import type { Id } from "../../../../../shared/ids";
import { useOperationQuery as useQuery } from "@/lib/postgres/operations";
import { Building2, Check, ChevronsUpDown, Plus, Settings } from "lucide-react";
import { Link as Link } from "@/i18n/navigation";
import { useEffect } from "react";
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
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useUIStore } from "@/stores/ui";

/**
 * Workspace switcher styled as a SidebarMenuButton so it matches the
 * rest of the nav (aligns to the same row height, collapses cleanly
 * to an icon strip, honours the sidebar's active/hover states).
 *
 * Falls back to the first available workspace if the persisted active
 * id is stale (deleted or user removed). Never renders a phantom
 * label at the trigger.
 */
export function WorkspaceSwitcher() {
  const ui = useUiText();

  const workspaces = useQuery(api.workspaces.listMine);
  const activeId = useUIStore((s) => s.activeWorkspaceId);
  const setActive = useUIStore((s) => s.setActiveWorkspaceId);
  const { isMobile } = useSidebar();

  useEffect(() => {
    if (workspaces === undefined) return;
    if (workspaces.length === 0) {
      if (activeId !== null) setActive(null);
      return;
    }
    const stillMember = activeId
      ? workspaces.some((w) => w._id === activeId)
      : false;
    if (!stillMember) setActive(workspaces[0]._id);
  }, [workspaces, activeId, setActive]);

  const current = workspaces?.find((w) => w._id === activeId) ?? null;
  const label =
    workspaces === undefined
      ? ui("Loading…")
      : current
        ? current.name
        : ui("No workspace");
  const sub = current
    ? `${ui(current.role)}${current.personal ? ui(" · personal") : ""}`
    : ui("Create a workspace to start");

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <div className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <Building2 className="size-4" />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{label}</span>
                <span className="truncate text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  {sub}
                </span>
              </div>
              <ChevronsUpDown className="ml-auto !size-4 text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-(--radix-dropdown-menu-trigger-width) min-w-64 rounded-lg"
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
          >
            <DropdownMenuLabel className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {ui("Your workspaces")}
            </DropdownMenuLabel>
            <DropdownMenuGroup>
              {workspaces?.map((w) => (
                <DropdownMenuItem
                  key={w._id}
                  onSelect={() => setActive(w._id)}
                  className="gap-2 p-2"
                >
                  <div className="flex size-6 items-center justify-center rounded-md border bg-background">
                    <Building2 className="size-3.5 text-muted-foreground" />
                  </div>
                  <div className="grid flex-1 text-xs leading-tight">
                    <span className="truncate font-medium text-foreground">
                      {w.name}
                    </span>
                    <span className="truncate text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                      {ui(w.role)}
                      {w.personal ? ui(" · personal") : ""}
                    </span>
                  </div>
                  {w._id === activeId && (
                    <Check className="size-4 text-primary" />
                  )}
                </DropdownMenuItem>
              ))}
              {workspaces?.length === 0 && (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">
                  {ui("No workspaces yet.")}
                </div>
              )}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            {current && <>
              <DropdownMenuItem asChild><Link href={`/dashboard/workspace/billing?workspaceId=${encodeURIComponent(current._id)}`}>{ui("Plans & billing")}</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link href={`/dashboard/workspace/usage?workspaceId=${encodeURIComponent(current._id)}`}>{ui("Usage")}</Link></DropdownMenuItem>
            </>}
            <DropdownMenuItem asChild className="gap-2 p-2">
              <Link href="/dashboard/workspace/settings">
                <Settings className="size-4 text-muted-foreground" />
                <span className="text-xs font-medium">
                  {ui("Workspace settings")}
                </span>
              </Link>
            </DropdownMenuItem>
            {current?.role === "admin" && !current.personal && (
              <DropdownMenuItem asChild>
                <Link href="/dashboard/team">{ui("Team activity")}</Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link href="/dashboard/invitations">{ui("Invitations")}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/dashboard/organization">{ui("Organizations")}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="gap-2 p-2">
              <Link href="/dashboard/workspace/settings?new=1">
                <Plus className="size-4 text-muted-foreground" />
                <span className="text-xs font-medium">
                  {ui("New workspace")}
                </span>
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/**
 * Hook for pages that need the active workspace id resolved to a
 * concrete value (falls back to null while the query is loading).
 */
export function useActiveWorkspaceId(): Id<"workspaces"> | null {
  return useUIStore((s) => s.activeWorkspaceId);
}

export function useResolvedWorkspace() {
  const workspaces = useQuery(api.workspaces.listMine);
  const activeId = useUIStore((s) => s.activeWorkspaceId);
  return (
    workspaces?.find((w) => w._id === activeId) ??
    workspaces?.find((w) => w.personal) ??
    workspaces?.[0]
  );
}
