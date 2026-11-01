"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/workspace-api";
import type { Id } from "../../../../../../../shared/ids";
import {useOperationQuery as useQuery} from "@/lib/postgres/operations";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  Loader2,
} from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import { useMemo, useState } from "react";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";
import { useUIStore } from "@/stores/ui";

/**
 * Team analytics page. Per-workspace, per-member rollup for the
 * current calendar month: documents authored, AI usage (small/large),
 * comments posted, and mentions received.
 *
 * Workspace selection follows the sidebar's active workspace so users
 * don't juggle two switchers. The header links back to `/workspace`
 * for admins to change the active pick.
 */

type Row = {
  userId: Id<"users">;
  name: string | null;
  email: string | null;
  role: "viewer" | "editor" | "admin";
  docsAuthored: number;
  aiRequests: number;
  aiRequestsSmall: number;
  aiRequestsLarge: number;
  commentsPosted: number;
  mentionsReceived: number;
};

type SortKey =
  | "name"
  | "role"
  | "docsAuthored"
  | "aiRequests"
  | "commentsPosted"
  | "mentionsReceived";

type SortDir = "asc" | "desc";

export default function TeamPage() {
  const ui = useUiText();

  const activeId = useUIStore((s) => s.activeWorkspaceId);
  const workspaces = useQuery(api.workspaces.listMine);
  // Refresh time-sensitive usage queries so the month key does not stay stale.
  const now = useNow(60_000);
  // Admin-only on the server (rows include member emails), so don't
  // subscribe as a viewer/editor.
  const activeWorkspace = workspaces?.find((w) => w._id === activeId);
  const isAdmin = activeWorkspace?.role === "admin";
  const analytics = useQuery(
    api.teamAnalytics.forWorkspace,
    activeId && isAdmin ? { workspaceId: activeId, now } : "skip",
  );
  const [sortKey, setSortKey] = useState<SortKey>("aiRequests");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const sortedRows = useMemo(() => {
    if (!analytics) return [];
    const rows = [...analytics.rows];
    const dir = sortDir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      const av = sortValue(a, sortKey);
      const bv = sortValue(b, sortKey);
      if (typeof av === "string" && typeof bv === "string") {
        return av.localeCompare(bv) * dir;
      }
      return ((av as number) - (bv as number)) * dir;
    });
    return rows;
  }, [analytics, sortKey, sortDir]);

  const activeName = activeWorkspace?.name ?? "…";

  const onSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(key);
    // Numeric columns default to desc (biggest first); text defaults to asc.
    setSortDir(key === "name" || key === "role" ? "asc" : "desc");
  };

  return (
    <div className="mx-auto max-w-6xl px-5 py-8 sm:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
            {ui("Team")}</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            {ui("Activity — ")}{activeName}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {ui("Current calendar month")}{analytics ? ` (${analytics.monthKey})` : ""}{ui(". Documents, comment threads, mentions and AI requests are scoped to this workspace.")}</p>
        </div>
        <Link
          href="/dashboard/workspace"
          className="text-xs font-medium text-primary underline-offset-4 hover:underline"
        >
          {ui("Manage workspace →")}</Link>
      </header>

      {!activeId ? (
        <EmptyState
          title={ui("Pick a workspace")}
          body="Use the sidebar switcher to choose which team to inspect."
        />
      ) : workspaces !== undefined && !isAdmin ? (
        <EmptyState
          title={ui("Admins only")}
          body="Team activity is visible to workspace admins."
        />
      ) : analytics === undefined ? (
        <div className="mt-8 flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />{ui(" Loading team activity…")}</div>
      ) : (
        <>
          <TotalsRow totals={analytics.totals} rowCount={sortedRows.length} />
          <div className="mt-6 overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  <Th
                    label={ui("Member")}
                    active={sortKey === "name"}
                    dir={sortDir}
                    onClick={() => onSort("name")}
                    align="left"
                  />
                  <Th
                    label={ui("Role")}
                    active={sortKey === "role"}
                    dir={sortDir}
                    onClick={() => onSort("role")}
                    align="left"
                  />
                  <Th
                    label={ui("Docs")}
                    active={sortKey === "docsAuthored"}
                    dir={sortDir}
                    onClick={() => onSort("docsAuthored")}
                    align="right"
                  />
                  <Th
                    label={ui("AI (S / L / total)*")}
                    active={sortKey === "aiRequests"}
                    dir={sortDir}
                    onClick={() => onSort("aiRequests")}
                    align="right"
                  />
                  <Th
                    label={ui("Comments")}
                    active={sortKey === "commentsPosted"}
                    dir={sortDir}
                    onClick={() => onSort("commentsPosted")}
                    align="right"
                  />
                  <Th
                    label={ui("Mentions")}
                    active={sortKey === "mentionsReceived"}
                    dir={sortDir}
                    onClick={() => onSort("mentionsReceived")}
                    align="right"
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sortedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-xs italic text-muted-foreground"
                    >
                      {ui("No members yet.")}</td>
                  </tr>
                ) : (
                  sortedRows.map((r) => (
                    <tr key={r.userId} className="hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">
                            {r.name ?? "Unnamed"}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {r.email ?? "no email"}
                          </p>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <RoleBadge role={r.role} />
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.docsAuthored}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="tabular-nums text-muted-foreground">
                          {r.aiRequestsSmall} / {r.aiRequestsLarge} /{" "}
                        </span>
                        <span className="tabular-nums font-medium text-foreground">
                          {r.aiRequests}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.commentsPosted}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.mentionsReceived}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function TotalsRow({
  totals,
  rowCount,
}: {
  totals: {
    docsAuthored: number;
    aiRequests: number;
    commentsPosted: number;
    mentionsReceived: number;
  };
  rowCount: number;
}) {
  const cards: Array<{ label: string; value: number }> = [
    { label: "Members", value: rowCount },
    { label: "Docs", value: totals.docsAuthored },
    { label: "AI requests", value: totals.aiRequests },
    { label: "Comments", value: totals.commentsPosted },
    { label: "Mentions", value: totals.mentionsReceived },
  ];
  return (
    <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-5">
      {cards.map((c) => (
        <div
          key={c.label}
          className="rounded-2xl border border-border bg-card px-4 py-3"
        >
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {c.label}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{c.value}</p>
        </div>
      ))}
    </div>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="mt-8 rounded-2xl border border-dashed border-border bg-background p-10 text-center">
      <Building2 className="mx-auto size-8 text-muted-foreground" />
      <p className="mt-4 font-semibold">{title}</p>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
    </div>
  );
}

function Th({
  label,
  active,
  dir,
  onClick,
  align,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
  align: "left" | "right";
}) {
  const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th
      className={cn(
        "px-4 py-3",
        align === "right" ? "text-right" : "text-left",
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "flex w-full items-center gap-1 rounded transition hover:text-foreground",
          align === "right" ? "justify-end" : "justify-start",
          active && "text-foreground",
        )}
      >
        <span>{label}</span>
        <Icon className="size-3" />
      </button>
    </th>
  );
}

function RoleBadge({ role }: { role: Row["role"] }) {
  // Color coding so admin (primary/violet) reads distinct from editor
  // (subtle) and viewer (muted) at a glance without needing to read
  // the text label.
  const styles: Record<Row["role"], string> = {
    admin: "bg-primary/15 text-primary",
    editor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    viewer: "bg-muted text-muted-foreground",
  };
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em]",
        styles[role],
      )}
    >
      {role}
    </span>
  );
}

function sortValue(row: Row, key: SortKey): string | number {
  switch (key) {
    case "name":
      return (row.name ?? row.email ?? "").toLowerCase();
    case "role":
      return row.role;
    default:
      return row[key];
  }
}
