"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import {
  Building2,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  UserMinus,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useNow } from "@/hooks/use-now";
import { useUIStore } from "@/stores/ui";

type Role = "viewer" | "editor" | "admin";

export default function WorkspacePage() {
  const searchParams = useSearchParams();
  const wantsNew = searchParams.get("new") === "1";
  const workspaces = useQuery(api.workspaces.listMine);
  const activeId = useUIStore((s) => s.activeWorkspaceId);
  const setActive = useUIStore((s) => s.setActiveWorkspaceId);
  const createWorkspace = useMutation(api.workspaces.createWorkspace);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  // Initialized from the ?new=1 query param so hitting "New workspace"
  // in the switcher lands you directly on the create form. Users can
  // dismiss with Cancel afterwards.
  const [showCreate, setShowCreate] = useState(wantsNew);

  const active = workspaces?.find((w) => w._id === activeId) ?? null;

  const onCreate = async () => {
    const trimmed = newName.trim();
    if (trimmed.length === 0) {
      toast.error("Name required.");
      return;
    }
    setCreating(true);
    try {
      const id = await createWorkspace({ name: trimmed });
      setActive(id);
      setNewName("");
      setShowCreate(false);
      toast.success(`Created “${trimmed}”.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Create failed.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          Workspace
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          {active?.name ?? "Choose a workspace"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Manage members, invite collaborators, and control who can edit
          documents inside this workspace.
        </p>
      </div>

      {showCreate && (
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
          <p className="text-sm font-semibold text-foreground">
            Create a new workspace
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            You&apos;ll be added as its first admin. Add teammates below
            once it&apos;s created.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Workspace name"
              onKeyDown={(e) => {
                if (e.key === "Enter") void onCreate();
              }}
            />
            <div className="flex gap-2">
              <Button onClick={() => void onCreate()} disabled={creating}>
                {creating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}
                Create
              </Button>
              <Button variant="outline" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}

      {!active && workspaces && workspaces.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-8 text-center">
          <Building2 className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-4 font-semibold">Pick a workspace</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Use the switcher in the sidebar to choose which workspace to
            manage.
          </p>
        </div>
      )}

      {active && (
        <WorkspaceAdmin
          key={active._id}
          workspace={active}
          onDeleted={() => setActive(null)}
        />
      )}
    </div>
  );
}

function WorkspaceAdmin({
  workspace,
  onDeleted,
}: {
  workspace: {
    _id: Id<"workspaces">;
    name: string;
    personal: boolean;
    systemPrompt?: string;
    role: Role;
  };
  onDeleted: () => void;
}) {
  const members = useQuery(api.workspaces.listMembers, {
    workspaceId: workspace._id,
  });
  // Phase 9.2: seat summary drives the "X of Y seats" banner and
  // disables the invite input when the workspace is full so admins
  // don't hit the server-side seat cap after a round-trip.
  const billing = useQuery(api.workspaceBilling.forWorkspace, {
    workspaceId: workspace._id,
  });
  const invite = useMutation(api.workspaces.inviteByEmail);
  const invitePending = useMutation(api.workspaceInvitations.invite);
  const revokeInvitation = useMutation(api.workspaceInvitations.revoke);
  // useNow ticks the wall clock on a schedule instead of during
  // render, so the "expires in N days" copy stays honest without
  // tripping the react-hooks/purity rule.
  const now = useNow();
  const pendingInvites = useQuery(
    api.workspaceInvitations.listForWorkspace,
    workspace.role === "admin"
      ? { workspaceId: workspace._id, now }
      : "skip",
  );
  const setRole = useMutation(api.workspaces.setMemberRole);
  const removeMember = useMutation(api.workspaces.removeMember);
  const deleteWorkspace = useMutation(api.workspaces.deleteWorkspace);
  const updateSystemPrompt = useMutation(api.workspaces.updateSystemPrompt);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("editor");
  const [inviting, setInviting] = useState(false);
  // Initialize from the current workspace value. The parent passes
  // `key={workspace._id}` so switching workspaces remounts this
  // component and reruns useState with the fresh initial value —
  // avoids a stream→state useEffect the lint rule flags.
  const [systemPromptDraft, setSystemPromptDraft] = useState(
    workspace.systemPrompt ?? "",
  );
  const [savingPrompt, setSavingPrompt] = useState(false);
  const canManage = workspace.role === "admin";

  const onSavePrompt = async () => {
    setSavingPrompt(true);
    try {
      await updateSystemPrompt({
        workspaceId: workspace._id,
        systemPrompt: systemPromptDraft,
      });
      toast.success("Workspace instructions saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed.");
    } finally {
      setSavingPrompt(false);
    }
  };

  const onInvite = async () => {
    const trimmed = inviteEmail.trim();
    if (trimmed.length === 0) {
      toast.error("Email required.");
      return;
    }
    setInviting(true);
    try {
      // Try the direct-add path first (existing account). If the
      // invitee doesn't have an account yet, fall back to the
      // pending-invitation flow so they can accept after signing up.
      try {
        const res = await invite({
          workspaceId: workspace._id,
          email: trimmed,
          role: inviteRole,
        });
        toast.success(res.updated ? "Role updated." : `Added ${trimmed}.`);
      } catch (err) {
        // Matches on the stable `ERR_NO_ACCOUNT:` prefix the server
        // emits — human copy after the colon can be edited without
        // breaking this fallback.
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("ERR_NO_ACCOUNT")) {
          await invitePending({
            workspaceId: workspace._id,
            email: trimmed,
            role: inviteRole,
          });
          toast.success(
            `Invitation sent to ${trimmed} — they'll see it after signing up.`,
          );
        } else {
          throw err;
        }
      }
      setInviteEmail("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invite failed.");
    } finally {
      setInviting(false);
    }
  };

  const onRevokeInvite = async (
    invitationId: Id<"workspaceInvitations">,
    email: string,
  ) => {
    if (!window.confirm(`Revoke pending invitation to ${email}?`)) return;
    try {
      await revokeInvitation({ invitationId });
      toast.success("Invitation revoked.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Revoke failed.");
    }
  };

  const onDelete = async () => {
    if (
      !window.confirm(
        `Delete “${workspace.name}”? Every document and version in this workspace will be permanently removed. This cannot be undone.`,
      )
    )
      return;
    try {
      await deleteWorkspace({ workspaceId: workspace._id });
      onDeleted();
      toast.success("Workspace deleted.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  return (
    <div className="space-y-6">
      {canManage && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <p className="text-sm font-semibold text-foreground">
              Workspace AI instructions
            </p>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Free-form guidance prepended to every rewrite + chat request
            from this workspace. Great for team style guides, tone
            preferences, or project vocabulary.
          </p>
          <textarea
            value={systemPromptDraft}
            onChange={(e) => setSystemPromptDraft(e.target.value)}
            placeholder="e.g. Use plain, direct language. Cite sources when referenced. Prefer active voice."
            maxLength={2000}
            rows={4}
            className="mt-3 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          <div className="mt-2 flex items-center justify-between">
            <p className="text-[11px] text-muted-foreground">
              {systemPromptDraft.length} / 2000
            </p>
            <Button
              size="sm"
              onClick={() => void onSavePrompt()}
              disabled={
                savingPrompt ||
                systemPromptDraft === (workspace.systemPrompt ?? "")
              }
            >
              {savingPrompt ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              Save instructions
            </Button>
          </div>
        </div>
      )}

      {canManage && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-foreground">
                Invite by email
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Members with a SomVerba account are added instantly.
                New emails get a pending invitation they can accept
                after signing up (valid for 30 days).
              </p>
            </div>
            {billing && (
              <a
                href="/dashboard/workspace/billing"
                className={
                  billing.seatsInUse >= billing.seatLimit
                    ? "rounded-full bg-destructive/10 px-3 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/15"
                    : "rounded-full bg-muted px-3 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted/70"
                }
              >
                {billing.seatsInUse} / {billing.seatLimit} seats
              </a>
            )}
          </div>
          {billing && billing.seatsInUse >= billing.seatLimit && (
            <p className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              Seat limit reached.{" "}
              <a
                href="/dashboard/workspace/billing"
                className="font-medium underline underline-offset-4"
              >
                Upgrade the plan
              </a>{" "}
              or remove a member to invite more.
            </p>
          )}
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
            <Input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="teammate@example.com"
              disabled={
                billing !== undefined &&
                billing.seatsInUse >= billing.seatLimit
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") void onInvite();
              }}
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as Role)}
              className="rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
              <option value="admin">Admin</option>
            </select>
            <Button
              onClick={() => void onInvite()}
              disabled={
                inviting ||
                (billing !== undefined &&
                  billing.seatsInUse >= billing.seatLimit)
              }
            >
              {inviting && <Loader2 className="size-4 animate-spin" />}
              Invite
            </Button>
          </div>
        </div>
      )}

      {canManage && pendingInvites && pendingInvites.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-semibold text-foreground">
            Pending invitations
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {pendingInvites.length} invitation
            {pendingInvites.length === 1 ? "" : "s"} awaiting acceptance.
          </p>
          <ul className="mt-3 grid gap-2">
            {pendingInvites.map((inv) => {
              const expiresIn = Math.max(
                0,
                Math.round((inv.expiresAt - now) / (24 * 60 * 60 * 1000)),
              );
              return (
                <li
                  key={inv._id}
                  className="flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {inv.email}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {inv.role} · expires in {expiresIn} day
                      {expiresIn === 1 ? "" : "s"}
                      {inv.invitedByName ? ` · from ${inv.invitedByName}` : ""}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void onRevokeInvite(inv._id, inv.email)}
                  >
                    <Trash2 className="size-4" />
                    Revoke
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div>
            <p className="text-sm font-semibold text-foreground">Members</p>
            <p className="text-xs text-muted-foreground">
              {members === undefined
                ? "Loading…"
                : `${members.length} ${members.length === 1 ? "person" : "people"}`}
            </p>
          </div>
        </div>
        {members === undefined ? (
          <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading members…
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {members.map((m) => (
              <MemberRow
                key={m._id}
                member={m}
                canManage={canManage}
                onRole={async (role) => {
                  try {
                    await setRole({
                      workspaceId: workspace._id,
                      userId: m.userId,
                      role,
                    });
                    toast.success(
                      `${m.email ?? m.name ?? "Member"} is now ${role}.`,
                    );
                  } catch (err) {
                    toast.error(
                      err instanceof Error ? err.message : "Failed.",
                    );
                  }
                }}
                onRemove={async () => {
                  if (
                    !window.confirm(
                      `Remove ${m.email ?? m.name ?? "this member"} from the workspace?`,
                    )
                  )
                    return;
                  try {
                    await removeMember({
                      workspaceId: workspace._id,
                      userId: m.userId,
                    });
                    toast.success("Member removed.");
                  } catch (err) {
                    toast.error(
                      err instanceof Error ? err.message : "Failed.",
                    );
                  }
                }}
              />
            ))}
          </ul>
        )}
      </div>

      {canManage && !workspace.personal && (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5">
          <p className="text-sm font-semibold text-destructive">
            Danger zone
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Deleting a workspace also deletes every document, version, and
            membership inside it. Personal workspaces can&apos;t be
            deleted from here.
          </p>
          <Button
            variant="outline"
            className="mt-4 border-destructive text-destructive hover:bg-destructive/10"
            onClick={() => void onDelete()}
          >
            <Trash2 className="size-4" /> Delete workspace
          </Button>
        </div>
      )}
    </div>
  );
}

function MemberRow({
  member,
  canManage,
  onRole,
  onRemove,
}: {
  member: {
    _id: Id<"workspaceMembers">;
    userId: Id<"users">;
    role: Role;
    email: string | null;
    name: string | null;
  };
  canManage: boolean;
  onRole: (role: Role) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  return (
    <li className="flex items-center justify-between gap-4 px-5 py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">
          {member.name ?? "Unnamed"}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {member.email ?? "no email"}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {canManage ? (
          <select
            value={member.role}
            onChange={(e) => void onRole(e.target.value as Role)}
            className="rounded-md border border-input bg-background px-2 py-1 text-xs"
          >
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
            <option value="admin">Admin</option>
          </select>
        ) : (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {member.role}
          </span>
        )}
        {canManage && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Remove member"
            onClick={() => void onRemove()}
            className="text-destructive hover:bg-destructive/10"
          >
            <UserMinus className="size-4" />
          </Button>
        )}
      </div>
    </li>
  );
}

// Silence "unused Label" warning in some setups if Label isn't otherwise
// referenced — the import stays because Input uses Label associations
// internally for accessibility.
void Label;
