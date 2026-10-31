"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/workspace-api";
import {useOperationQuery as useQuery} from "@/lib/postgres/operations";
import {usePostgresSession} from "@/lib/postgres/session";
import { MailPlus } from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";

/**
 * Header badge that appears when the current user has one or more
 * pending workspace or organization invitations. Deep-links to `/dashboard/invitations`
 * so accept/decline lives on a dedicated page (single place to review
 * everything at once).
 *
 * Hidden completely when there are no pending invites — no empty
 * badge / grayed icon, since it'd otherwise be permanent visual clutter
 * for the 99% case where nothing is pending.
 *
 * Only subscribes when the user is authenticated so unauth'd landing
 * paints don't start a PostgreSQL API query that will just return `[]`.
 */
export function InvitationsBadge() {
  const ui = useUiText();

  const isAuthenticated=!!usePostgresSession().data?.user.emailVerified;
  const now = useNow();
  const invites = useQuery(
    api.workspaceInvitations.listMine,
    isAuthenticated ? { now } : "skip",
  );
  const orgInvites = useQuery(
    api.organizations.listMyInvitations,
    isAuthenticated ? { now } : "skip",
  );
  const count = (invites?.length ?? 0) + (orgInvites?.length ?? 0);
  if (count === 0) return null;
  const badgeLabel = count >= 99 ? "99+" : String(count);
  return (
    <Link
      href="/dashboard/invitations"
      className={cn(
        "relative inline-flex size-8 items-center justify-center rounded-md text-primary transition hover:bg-primary/10",
      )}
      aria-label={`${badgeLabel} pending invitation${count === 1 ? "" : "s"}`}
      title={ui("Pending invitations")}
    >
      <MailPlus className="size-4" />
      <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[9px] font-semibold leading-4 text-primary-foreground">
        {badgeLabel}
      </span>
    </Link>
  );
}
