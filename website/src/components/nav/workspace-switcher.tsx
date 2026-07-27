"use client";

import { Popover } from "@base-ui/react/popover";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Building2, Check, ChevronsUpDown, Plus, Settings } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useUIStore } from "@/stores/ui";
import { cn } from "@/lib/utils";

/**
 * Compact workspace switcher shown at the top of the user sidebar.
 * Reads all workspaces the caller belongs to, tracks the active one
 * in the Zustand UI store (persisted to localStorage), and offers
 * quick nav to the workspace-settings page. If the persisted active
 * workspace is stale (deleted, or user removed) we fall back to the
 * first available so the picker never shows a phantom label.
 */
export function WorkspaceSwitcher() {
  const workspaces = useQuery(api.workspaces.listMine);
  const activeId = useUIStore((s) => s.activeWorkspaceId);
  const setActive = useUIStore((s) => s.setActiveWorkspaceId);
  const [open, setOpen] = useState(false);

  // If the persisted activeId doesn't resolve to a workspace we're
  // currently a member of, fall back to the first available. Runs
  // whenever workspaces load or membership changes underfoot.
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

  return (
    <div className="border-b border-sidebar-border px-3 py-3">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          className={cn(
            "flex w-full items-center gap-2 rounded-lg border border-sidebar-border bg-background/60 px-3 py-2 text-left text-sm font-medium text-foreground transition hover:bg-muted",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
          )}
        >
          <span className="grid size-7 place-items-center rounded-md bg-primary/10 text-primary">
            <Building2 className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs">
              {workspaces === undefined
                ? "Loading…"
                : current
                  ? current.name
                  : "No workspace"}
            </p>
            {current && (
              <p className="truncate text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                {current.role}
              </p>
            )}
          </div>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6} align="start">
            <Popover.Popup className="z-50 w-64 rounded-xl border border-border bg-popover p-1 shadow-lg">
              <p className="px-3 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Your workspaces
              </p>
              <ul className="mt-1 grid gap-0.5">
                {workspaces?.map((w) => (
                  <li key={w._id}>
                    <button
                      type="button"
                      onClick={() => {
                        setActive(w._id);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
                      )}
                    >
                      <Building2 className="size-3.5 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-foreground">
                          {w.name}
                        </p>
                        <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                          {w.role}
                          {w.personal && " · personal"}
                        </p>
                      </div>
                      {w._id === activeId && (
                        <Check className="size-3.5 text-primary" />
                      )}
                    </button>
                  </li>
                ))}
                {workspaces?.length === 0 && (
                  <li className="px-2 py-1.5 text-xs text-muted-foreground">
                    No workspaces yet.
                  </li>
                )}
              </ul>
              <div className="my-1 border-t border-border" />
              <Link
                href="/dashboard/workspace/settings"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted"
              >
                <Settings className="size-3.5 text-muted-foreground" />
                Workspace settings
              </Link>
              <Link
                href="/dashboard/workspace/settings?new=1"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted"
              >
                <Plus className="size-3.5 text-muted-foreground" />
                New workspace
              </Link>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

/**
 * Hook for pages that need the active workspace id resolved to a
 * concrete value (falls back to null while the query is loading).
 */
export function useActiveWorkspaceId(): Id<"workspaces"> | null {
  return useUIStore((s) => s.activeWorkspaceId);
}
