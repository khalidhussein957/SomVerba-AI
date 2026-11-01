"use client";


import {useUiText} from "@/i18n/use-ui-text";
import {useInboxPage,useReadNotifications} from "@/lib/postgres/notifications-client";


import {
  AtSign,
  Bell,
  CheckCheck,
  MessageSquare,
  UserPlus,
} from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import { useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Full-page notifications inbox. Complements the header dropdown by
 * showing every notification (paginated), with kind + read filters
 * and bulk actions. The header dropdown remains the "recent 40"
 * quick view; this page is where users go when they want to scan or
 * clean up.
 */

type KindFilter = "all" | "mention" | "comment" | "comment_reply" | "assignment";
type ReadFilter = "all" | "unread" | "read";

const KIND_ICONS: Record<KindFilter, typeof Bell> = {
  all: Bell,
  mention: AtSign,
  comment: MessageSquare,
  comment_reply: MessageSquare,
  assignment: UserPlus,
};

const KIND_LABELS: Record<KindFilter, string> = {
  all: "All",
  mention: "Mentions",
  comment: "Comments",
  comment_reply: "Replies",
  assignment: "Assignments",
};

export default function InboxPage() {
  const ui = useUiText();

  const [kind, setKind] = useState<KindFilter>("all");
  const [readState, setReadState] = useState<ReadFilter>("all");
  // `pages` accumulates fetched pages so "Load more" appends instead
  // of replaces. Cursor state lives here so we can reset on filter
  // change.
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);

  // Reset pagination whenever the filters change.
  const resetToFirstPage = useCallback(() => {
    setCursors([undefined]);
  }, []);

  return (
    <div className="mx-auto grid max-w-3xl gap-6 px-5 py-8 sm:px-8">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{ui("Inbox")}</h1>
        <MarkAllReadButton />
      </header>

      <div className="flex flex-wrap gap-2">
        {(Object.keys(KIND_LABELS) as KindFilter[]).map((k) => {
          const Icon = KIND_ICONS[k];
          return (
            <button
              key={k}
              type="button"
              onClick={() => {
                setKind(k);
                resetToFirstPage();
              }}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium transition",
                kind === k
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              <Icon className="size-3.5" />
              {KIND_LABELS[k]}
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-1 rounded-full border border-border p-1">
          {(["all", "unread", "read"] as ReadFilter[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setReadState(s);
                resetToFirstPage();
              }}
              className={cn(
                "rounded-full px-3 py-0.5 text-xs font-medium capitalize transition",
                readState === s
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <ul className="grid gap-2">
        {cursors.map((cursor, i) => (
          <InboxPageChunk
            key={i}
            cursor={cursor}
            kind={kind}
            readState={readState}
            onLoadMore={(next) => {
              setCursors((cur) => {
                // Guard against double-appends when the user
                // clicks Load more twice.
                if (cur[cur.length - 1] === next) return cur;
                return [...cur, next];
              });
            }}
            isLast={i === cursors.length - 1}
          />
        ))}
      </ul>
    </div>
  );
}

function MarkAllReadButton() {
  const ui = useUiText();

  // Subscribe to the lightweight unread-count query only — pulling
  // the full listWithUnread payload just to render one integer
  // would waste bandwidth on every notification write.
  const unread = useInboxPage().data?.unreadCount;
  const read = useReadNotifications().mutate;
  const markAllRead = () => read({ids:null});
  if (!unread) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => void markAllRead()}
      className="ml-auto"
    >
      <CheckCheck className="size-4" />
      {ui("Mark all read (")}{unread >= 99 ? "99+" : unread})
    </Button>
  );
}

/**
 * One "page" of the paginated inbox. Split into its own component so
 * appending a new cursor doesn't re-fetch or re-render prior pages.
 */
function InboxPageChunk({
  cursor,
  kind,
  readState,
  onLoadMore,
  isLast,
}: {
  cursor: string | undefined;
  kind: KindFilter;
  readState: ReadFilter;
  onLoadMore: (next: string) => void;
  isLast: boolean;
}) {
  const ui = useUiText();

  const page = useInboxPage({
    kind,
    readState,
    cursor,
  }).data;
  const markRead = useReadNotifications().mutate;
  const items = useMemo(() => page?.items ?? [], [page]);

  if (page === undefined) {
    return (
      <li className="rounded-md border border-border bg-background p-4 text-xs italic text-muted-foreground">
        {ui("Loading…")}</li>
    );
  }
  if (items.length === 0 && cursor === undefined) {
    return (
      <li className="rounded-md border border-dashed border-border bg-background p-6 text-center text-sm italic text-muted-foreground">
        {ui("No notifications match this filter.")}</li>
    );
  }
  return (
    <>
      {items.map((n) => (
        <li key={n._id}>
          <NotificationRow
            n={n}
            onClickMarkRead={() => void markRead({ ids: [n._id] })}
          />
        </li>
      ))}
      {isLast && page.nextCursor !== null && (
        <li>
          <Button
            variant="ghost"
            size="sm"
            className="mx-auto"
            onClick={() => onLoadMore(page.nextCursor as string)}
          >
            {ui("Load more")}</Button>
        </li>
      )}
    </>
  );
}

function NotificationRow({
  n,
  onClickMarkRead,
}: {
  n: {
    _id: string;
    _creationTime: number;
    kind: KindFilter;
    actorName: string | null;
    documentId: string;
    threadRowId: string | null;
    preview: string;
    readAt: number | null;
  };
  onClickMarkRead: () => void;
}) {
  const Icon = KIND_ICONS[n.kind];
  // Append `#thread=<id>` when the notification carries a comment
  // thread pointer so the editor can scroll / open the Comments
  // tab on mount instead of dropping the user at the top of the doc.
  const href = n.threadRowId
    ? `/dashboard/documents/${n.documentId}#thread=${n.threadRowId}`
    : `/dashboard/documents/${n.documentId}`;
  return (
    <Link
      href={href}
      onClick={onClickMarkRead}
      className={cn(
        "flex items-start gap-3 rounded-lg border border-border bg-background p-3 transition hover:bg-muted",
        n.readAt === null && "border-primary/40 bg-primary/[0.04]",
      )}
    >
      <span
        className={cn(
          "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full",
          n.readAt === null
            ? "bg-primary/15 text-primary"
            : "bg-muted text-muted-foreground",
        )}
      >
        <Icon className="size-4" />
      </span>
      <span className="grid flex-1 gap-0.5">
        <span className="text-sm text-foreground">{n.preview}</span>
        <span className="text-[11px] text-muted-foreground">
          {formatRelative(n._creationTime)}
          {n.actorName ? ` · ${n.actorName}` : ""}
        </span>
      </span>
      {n.readAt === null && (
        <span
          className="mt-2 size-2 shrink-0 rounded-full bg-primary"
          aria-hidden
        />
      )}
    </Link>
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
