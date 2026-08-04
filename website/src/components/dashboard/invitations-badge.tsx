"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { MailPlus } from "lucide-react";
import Link from "next/link";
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
 */
export function InvitationsBadge() {
  const invites = useQuery(api.workspaceInvitations.listMine, {});
  const count = invites?.length ?? 0;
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
      <span className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[9px] font-semibold leading-4 text-primary-foreground">
        {badgeLabel}
      </span>
    </Link>
  );
}
