"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { useMutation, useQuery } from "convex/react";
import { Building2, Check, Loader2, MailQuestion, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/use-now";
import { useUIStore } from "@/stores/ui";

type WorkspaceInvite = FunctionReturnType<
  typeof api.workspaceInvitations.listMine
>[number];
type OrgInvite = FunctionReturnType<
  typeof api.organizationInvitations.listMine
>[number];

/**
 * Invitee-facing landing page. Lists every pending invitation for
 * the signed-in user's email — both workspace invites (Phase 9.1)
 * and organization invites (Phase 9.3.4). Accept/decline runs
 * server-authoritative mutations.
 */

type WorkspaceRole = "viewer" | "editor" | "admin";
type OrgRole = "student" | "faculty" | "supervisor" | "orgAdmin";

const WORKSPACE_ROLE_COPY: Record<WorkspaceRole, string> = {
  viewer: "read-only access",
  editor: "can create and edit documents",
  admin: "full control including inviting others",
};

const ORG_ROLE_COPY: Record<OrgRole, string> = {
  student: "join as a student",
  faculty: "create + manage workspaces",
  supervisor: "read-only across every org workspace",
  orgAdmin: "full control of the organization",
};

const DAY_MS = 24 * 60 * 60 * 1000;

export default function InvitationsPage() {
  const now = useNow();
  const workspaceInvites = useQuery(api.workspaceInvitations.listMine, {
    now,
  });
  const orgInvites = useQuery(api.organizationInvitations.listMine, { now });

  const anyLoading =
    workspaceInvites === undefined || orgInvites === undefined;
  const totalCount =
    (workspaceInvites?.length ?? 0) + (orgInvites?.length ?? 0);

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
          Admins invite you to workspaces or entire organizations.
          Accepting adds you as a member with the role they picked.
        </p>
      </header>

      <div className="mt-8">
        {anyLoading ? (
          <div
            aria-busy
            className="flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 animate-spin" /> Loading invitations…
          </div>
        ) : totalCount === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-background p-10 text-center">
            <MailQuestion className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-4 font-semibold">No pending invitations</p>
            <p className="mt-2 text-sm text-muted-foreground">
              You&apos;ll see workspace or organization invites here as
              soon as an admin sends one to your email.
            </p>
          </div>
        ) : (
          <div className="grid gap-6">
            {(orgInvites?.length ?? 0) > 0 && (
              <OrganizationInvitationsList
                invites={orgInvites ?? []}
                now={now}
              />
            )}
            {(workspaceInvites?.length ?? 0) > 0 && (
              <WorkspaceInvitationsList
                invites={workspaceInvites ?? []}
                now={now}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function WorkspaceInvitationsList({
  invites,
  now,
}: {
  invites: WorkspaceInvite[];
  now: number;
}) {
  const accept = useMutation(api.workspaceInvitations.accept);
  const decline = useMutation(api.workspaceInvitations.decline);
  const setActiveWorkspaceId = useUIStore((s) => s.setActiveWorkspaceId);
  const router = useRouter();
  const [busyId, setBusyId] = useState<Id<"workspaceInvitations"> | null>(
    null,
  );

  const onAccept = async (id: Id<"workspaceInvitations">) => {
    setBusyId(id);
    try {
      const workspaceId = await accept({ invitationId: id });
      setActiveWorkspaceId(workspaceId);
      toast.success("Joined workspace.");
      router.push("/dashboard/workspace");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Accept failed.");
    } finally {
      setBusyId(null);
    }
  };

  const onDecline = async (id: Id<"workspaceInvitations">) => {
    if (!window.confirm("Decline this invitation?")) return;
    setBusyId(id);
    try {
      await decline({ invitationId: id });
      toast.success("Invitation declined.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Decline failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section>
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        Workspaces ({invites.length})
      </h2>
      <ul aria-label="Pending workspace invitations" className="grid gap-3">
        {invites.map((inv) => {
          const expiresIn = daysUntil(inv.expiresAt, now);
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
                    {WORKSPACE_ROLE_COPY[inv.role]}
                    {inv.invitedByName ? ` · from ${inv.invitedByName}` : ""}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Expires in {expiresIn} day{expiresIn === 1 ? "" : "s"}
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
      </ul>
    </section>
  );
}

function OrganizationInvitationsList({
  invites,
  now,
}: {
  invites: OrgInvite[];
  now: number;
}) {
  const accept = useMutation(api.organizationInvitations.accept);
  const decline = useMutation(api.organizationInvitations.decline);
  const setActiveOrganizationId = useUIStore(
    (s) => s.setActiveOrganizationId,
  );
  const router = useRouter();
  const [busyId, setBusyId] = useState<Id<"organizationInvitations"> | null>(
    null,
  );

  const onAccept = async (id: Id<"organizationInvitations">) => {
    setBusyId(id);
    try {
      const organizationId = await accept({ invitationId: id });
      // Flip the sidebar's active org so the destination page
      // lands on the freshly-joined org, not whichever one was
      // previously selected. Review fix #16.
      setActiveOrganizationId(organizationId);
      toast.success("Joined organization.");
      router.push("/dashboard/organization");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Accept failed.");
    } finally {
      setBusyId(null);
    }
  };

  const onDecline = async (id: Id<"organizationInvitations">) => {
    if (!window.confirm("Decline this invitation?")) return;
    setBusyId(id);
    try {
      await decline({ invitationId: id });
      toast.success("Invitation declined.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Decline failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section>
      <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        <Building2 className="size-3.5" />
        Organizations ({invites.length})
      </h2>
      <ul
        aria-label="Pending organization invitations"
        className="grid gap-3"
      >
        {invites.map((inv) => {
          const expiresIn = daysUntil(inv.expiresAt, now);
          const busy = busyId === inv._id;
          return (
            <li
              key={inv._id}
              className="rounded-2xl border border-border bg-card p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-foreground">
                    {inv.organizationName ?? "Unnamed organization"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Invited as <strong>{inv.role}</strong> —{" "}
                    {ORG_ROLE_COPY[inv.role]}
                    {inv.invitedByName ? ` · from ${inv.invitedByName}` : ""}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Expires in {expiresIn} day{expiresIn === 1 ? "" : "s"}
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
      </ul>
    </section>
  );
}

function daysUntil(ts: number, now: number): number {
  return Math.max(0, Math.round((ts - now) / DAY_MS));
}
