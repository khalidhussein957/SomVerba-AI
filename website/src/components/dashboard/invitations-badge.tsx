"use client";

import { api } from "@convex/_generated/api";
import { useConvexAuth, useQuery } from "convex/react";
import { MailPlus } from "lucide-react";
import Link from "next/link";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";

/**
 * Header badge that appears when the current user has one or more
 * pending workspace invitations. Deep-links to `/dashboard/invitations`
 * so accept/decline lives on a dedicated page (single place to review
 * everything at once).
 *
 * Hidden completely when there are no pending invites — no empty
 * badge / grayed icon, since it'd otherwise be permanent visual clutter
 * for the 99% case where nothing is pending.
 *
 * Only subscribes when the user is authenticated so unauth'd landing
 * paints don't open a Convex subscription that will just return `[]`.
 */
export function InvitationsBadge() {
  const { isAuthenticated } = useConvexAuth();
  const now = useNow();
  const workspaceInvites = useQuery(
    api.workspaceInvitations.listMine,
    isAuthenticated ? { now } : "skip",
  );
  const orgInvites = useQuery(
    api.organizationInvitations.listMine,
    isAuthenticated ? { now } : "skip",
  );
  // Wait until BOTH queries resolve before deciding the count.
  // Otherwise the badge flickers "1 → 2" when the two queries
  // arrive on separate frames. Review fix #20.
  if (isAuthenticated && (workspaceInvites === undefined || orgInvites === undefined)) {
    return null;
  }
  const count = (workspaceInvites?.length ?? 0) + (orgInvites?.length ?? 0);
  if (count === 0) return null;
  const badgeLabel = count >= 99 ? "99+" : String(count);
  return (
    <Link
      href="/dashboard/invitations"
      className={cn(
        "relative inline-flex size-8 items-center justify-center rounded-md text-primary transition hover:bg-primary/10",
      )}
      aria-label={`${badgeLabel} pending invitation${count === 1 ? "" : "s"}`}
      title="Pending invitations"
    >
      <MailPlus className="size-4" />
      <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[9px] font-semibold leading-4 text-primary-foreground">
        {badgeLabel}
      </span>
    </Link>
  );
}
