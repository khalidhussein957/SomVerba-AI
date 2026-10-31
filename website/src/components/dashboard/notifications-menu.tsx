"use client";


import {useUiText} from "@/i18n/use-ui-text";
import {useInboxPage,useReadNotifications} from "@/lib/postgres/notifications-client";


import { Bell } from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * Header bell + notifications dropdown. Reactive via useQuery so
 * badge + list update when a new mention / comment / assignment
 * lands anywhere in the caller's workspace(s).
 *
 * Clicking a row navigates to `/dashboard/documents/{docId}` and
 * marks that row read. "Mark all read" clears the badge without
 * navigation. Rows older than 7 days show a "Today / Yesterday /
 * n days ago" short label so the list stays scannable.
 */
export function NotificationsMenu() {
  const ui = useUiText();

  // Single-query surface — halves the live-query invalidation
  // traffic vs. subscribing separately to `list` + `unreadCount`.
  const inbox = useInboxPage({}, {throwOnError:false});
  const data=inbox.data;
  const markRead = useReadNotifications().mutate;
  const markAllRead = () => markRead({ids:null});

  const notifications = data?.items;
  const unreadCount = data?.unreadCount ?? 0;
  const badgeLabel = unreadCount >= 99 ? "99+" : String(unreadCount);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "relative inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground",
        )}
        aria-label={`${ui("Notifications")}${unreadCount > 0 ? ` (${badgeLabel} ${ui("unread")})` : ""}`}
        title={ui("Notifications")}
      >
        <Bell className="size-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[9px] font-semibold leading-4 text-primary-foreground">
            {badgeLabel}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="max-h-[70vh] w-[min(96vw,22rem)] overflow-hidden p-0"
      >
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui("Notifications")}</p>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void markAllRead()}
              className="text-[11px] text-primary underline-offset-4 hover:underline"
      >
              {ui("Mark all read")}</button>
          )}
        </div>
        <div className="border-b border-border px-3 py-1 text-right">
          <Link
            href="/dashboard/inbox"
            className="text-[11px] text-primary underline-offset-4 hover:underline"
          >
            {ui("Open inbox →")}</Link>
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {inbox.error ? <button type="button" className="p-4 text-xs text-destructive" onClick={()=>void inbox.refetch()}>{ui('Could not load notifications. Retry')}</button> : notifications === undefined ? (
            <p className="p-4 text-xs text-muted-foreground">{ui("Loading…")}</p>
          ) : notifications.length === 0 ? (
            <p className="p-4 text-xs italic text-muted-foreground">
              {ui("No notifications yet — mentions and comment activity land here.")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {notifications.map((n) => (
                <li key={n._id}>
                  <Link
                    // Include `#thread=…` when the notification
                    // came from a comment thread so the editor can
                    // scroll to it on mount.
                    href={
                      n.threadRowId
                        ? `/dashboard/documents/${n.documentId}#thread=${n.threadRowId}`
                        : `/dashboard/documents/${n.documentId}`
                    }
                    onClick={() => void markRead({ ids: [n._id] })}
                    className={cn(
                      "flex items-start gap-3 px-3 py-2 text-left transition hover:bg-muted",
                      n.readAt === null && "bg-primary/[0.04]",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-1 size-2 shrink-0 rounded-full",
                        n.readAt === null ? "bg-primary" : "bg-transparent",
                      )}
                      aria-hidden
                    />
                    <span className="grid gap-0.5">
                      <span className="text-xs font-medium text-foreground">
                        {n.preview}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {formatRelative(n._creationTime)}
                        {n.actorName ? ` · ${n.actorName}` : ""}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function formatRelative(ts: number): string {
  const diffMs = Date.now() - ts;
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

// Marker export so future refactors don't lose the Id import if a
// consumer switches to a route-based lookup.
export type NotificationDocId = string;
