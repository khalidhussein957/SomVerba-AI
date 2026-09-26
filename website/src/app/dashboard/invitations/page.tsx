"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { Check, Loader2, MailQuestion, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/use-now";
import { useUIStore } from "@/stores/ui";

/**
 * Invitee-facing landing page. Lists every pending workspace
 * invitation for the signed-in user's email and lets them accept
 * (join the workspace, drop the invite) or decline (drop the invite
 * silently). Accepting also flips the sidebar's active workspace to
 * the newly-joined one so the next click lands in the right place.
 */

const ROLE_COPY: Record<"viewer" | "editor" | "admin", string> = {
  viewer: "read-only access",
  editor: "can create and edit documents",
  admin: "full control including inviting others",
};

const DAY_MS = 24 * 60 * 60 * 1000;

export default function InvitationsPage() {
  // useNow ticks once a minute via useSyncExternalStore — a stable
  // read the render body is allowed to consume. Also passed to the
  // Convex query so the server-side "hide expired" filter uses the
  // caller's clock (Convex queries can't read Date.now() themselves).
  const now = useNow();
  const invites = useQuery(api.workspaceInvitations.listMine, { now });
  const accept = useMutation(api.workspaceInvitations.accept);
  const decline = useMutation(api.workspaceInvitations.decline);
  // Organization invites (org roles + assignment enrollments).
  const orgInvites = useQuery(api.organizations.listMyInvitations, { now });
  const acceptOrg = useMutation(api.organizations.acceptInvitation);
  const declineOrg = useMutation(api.organizations.declineInvitation);
  const setActiveWorkspaceId = useUIStore((s) => s.setActiveWorkspaceId);
  const router = useRouter();
  const [busyId, setBusyId] = useState<
    Id<"workspaceInvitations"> | Id<"organizationInvitations"> | null
  >(null);

  const onAccept = async (invitationId: Id<"workspaceInvitations">) => {
    setBusyId(invitationId);
    try {
      const workspaceId = await accept({ invitationId });
      // Flip the active workspace BEFORE navigating so the writing
      // page reads the new id on first render. Zustand's `set` is
      // synchronous and the AppShell stays mounted across route
      // changes, so a subsequent render will see the new value.
      setActiveWorkspaceId(workspaceId);
      toast.success("Joined workspace.");
      router.push("/dashboard/workspace");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Accept failed.");
    } finally {
      setBusyId(null);
    }
  };

  const onDecline = async (invitationId: Id<"workspaceInvitations">) => {
    if (!window.confirm("Decline this invitation?")) return;
    setBusyId(invitationId);
    try {
      await decline({ invitationId });
      toast.success("Invitation declined.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Decline failed.");
    } finally {
      setBusyId(null);
    }
  };

  const onAcceptOrg = async (invitationId: Id<"organizationInvitations">) => {
    setBusyId(invitationId);
    try {
      const { workspaceId } = await acceptOrg({ invitationId });
      if (workspaceId) {
        // Assignment invite: jump straight into the submission workspace.
        setActiveWorkspaceId(workspaceId);
        toast.success("Joined the assignment.");
        router.push("/dashboard/workspace");
      } else {
        toast.success("Joined organization.");
        router.push("/dashboard/organization");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Accept failed.");
    } finally {
      setBusyId(null);
    }
  };

  const onDeclineOrg = async (invitationId: Id<"organizationInvitations">) => {
    if (!window.confirm("Decline this invitation?")) return;
    setBusyId(invitationId);
    try {
      await declineOrg({ invitationId });
      toast.success("Invitation declined.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Decline failed.");
    } finally {
      setBusyId(null);
    }
  };

  const loading = invites === undefined || orgInvites === undefined;
  const empty = !loading && invites.length === 0 && orgInvites.length === 0;

  return (
    <div className="mx-auto max-w-3xl px-5 py-8 sm:px-8">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Invitations
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          Pending invitations
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Workspace and organization admins send invitations to your
          email. Nothing changes until you accept.
        </p>
      </header>

      <div className="mt-8">
        {loading ? (
          <div
            aria-busy
            className="flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 animate-spin" /> Loading invitations…
          </div>
        ) : empty ? (
          <div className="rounded-2xl border border-dashed border-border bg-background p-10 text-center">
            <MailQuestion className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-4 font-semibold">No pending invitations</p>
            <p className="mt-2 text-sm text-muted-foreground">
              You&apos;ll see workspace and organization invites here as
              soon as an admin sends one to your email.
            </p>
          </div>
        ) : (
          <ul aria-label="Pending invitations" className="grid gap-3">
            {invites.map((inv) => {
              const expiresIn = Math.max(
                0,
                Math.round((inv.expiresAt - now) / DAY_MS),
              );
              const busy = busyId === inv._id;
              return (
                <li
                  key={inv._id}
                  className="rounded-2xl border border-border bg-card p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-base font-semibold text-foreground">
                        {inv.workspaceName ?? "Unnamed workspace"}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Invited as <strong>{inv.role}</strong> —{" "}
                        {ROLE_COPY[inv.role]}
                        {inv.invitedByName ? ` · from ${inv.invitedByName}` : ""}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Expires in {expiresIn} day
                        {expiresIn === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void onDecline(inv._id)}
                      >
                        <X className="size-4" />
                        Decline
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void onAccept(inv._id)}
                      >
                        {busy ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Check className="size-4" />
                        )}
                        Accept
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
            {orgInvites.map((inv) => {
              const expiresIn = Math.max(
                0,
                Math.round((inv.expiresAt - now) / DAY_MS),
              );
              const busy = busyId === inv._id;
              return (
                <li
                  key={inv._id}
                  className="rounded-2xl border border-border bg-card p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-base font-semibold text-foreground">
                        {inv.organizationName}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {inv.assignmentTitle ? (
                          <>
                            Enrolled as a student in{" "}
                            <strong>{inv.assignmentTitle}</strong>
                          </>
                        ) : (
                          <>
                            Invited to the organization as{" "}
                            <strong>{inv.role}</strong>
                          </>
                        )}
                        {inv.invitedByName ? ` · from ${inv.invitedByName}` : ""}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Expires in {expiresIn} day
                        {expiresIn === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void onDeclineOrg(inv._id)}
                      >
                        <X className="size-4" />
                        Decline
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void onAcceptOrg(inv._id)}
                      >
                        {busy ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Check className="size-4" />
                        )}
                        Accept
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
