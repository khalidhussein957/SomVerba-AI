"use client";
import {confirmAction} from "@/lib/app-dialogs";


import {Link} from "@/i18n/navigation";
import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/workspace-api";
import type { Id } from "../../../../../../../../shared/ids";
import {useOperationMutation as useMutation,useOperationQuery as useQuery} from "@/lib/postgres/operations";
import {
  Building2,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  UserMinus,
} from "lucide-react";
import {useSearchParams} from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNow } from "@/hooks/use-now";
import { useUIStore } from "@/stores/ui";
import { errorMessage } from "@/lib/utils";

type Role = "viewer" | "editor" | "admin";

export default function WorkspacePage() {
  const ui = useUiText();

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
      toast.error(errorMessage(err, "Create failed."));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          {ui("Workspace")}</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          {active?.name ?? "Choose a workspace"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {ui("Manage members, invite collaborators, and control who can edit documents inside this workspace.")}</p>
      </div>

      {showCreate && (
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
          <p className="text-sm font-semibold text-foreground">
            {ui("Create a new workspace")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {ui("You'll be added as its first admin. Add teammates below once it's created.")}</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={ui("Workspace name")}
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
                {ui("Create")}</Button>
              <Button variant="outline" onClick={() => setShowCreate(false)}>
                {ui("Cancel")}</Button>
            </div>
          </div>
        </div>
      )}

      {!active && workspaces && workspaces.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-8 text-center">
          <Building2 className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-4 font-semibold">{ui("Pick a workspace")}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            {ui("Use the switcher in the sidebar to choose which workspace to manage.")}</p>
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
  const ui = useUiText();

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
      toast.error(errorMessage(err, "Failed."));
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
      // Existing members get a role update; everyone else gets a
      // pending invitation they accept from /dashboard/invitations.
      const res = await invite({
        workspaceId: workspace._id,
        email: trimmed,
        role: inviteRole,
      });
      toast.success(
        res.updated
          ? "Role updated."
          : `Invitation sent to ${trimmed} — they'll join once they accept.`,
      );
      setInviteEmail("");
    } catch (err) {
      toast.error(errorMessage(err, "Invite failed."));
    } finally {
      setInviting(false);
    }
  };

  const onRevokeInvite = async (
    invitationId: Id<"workspaceInvitations">,
    email: string,
  ) => {
    if (!(await confirmAction(`Revoke pending invitation to ${email}?`))) return;
    try {
      await revokeInvitation({ invitationId });
      toast.success("Invitation revoked.");
    } catch (err) {
      toast.error(errorMessage(err, "Revoke failed."));
    }
  };

  const onDelete = async () => {
    if (
      !(await confirmAction(`Delete “${workspace.name}”? Every document and version in this workspace will be permanently removed. This cannot be undone.`))
    )
      return;
    try {
      await deleteWorkspace({ workspaceId: workspace._id });
      onDeleted();
      toast.success("Workspace deleted.");
    } catch (err) {
      toast.error(errorMessage(err, "Delete failed."));
    }
  };

  return (
    <div className="space-y-6">
      {canManage && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <p className="text-sm font-semibold text-foreground">
              {ui("Workspace AI instructions")}</p>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {ui("Free-form guidance prepended to every rewrite + chat request from this workspace. Great for team style guides, tone preferences, or project vocabulary.")}</p>
          <textarea
            value={systemPromptDraft}
            onChange={(e) => setSystemPromptDraft(e.target.value)}
            placeholder={ui("e.g. Use plain, direct language. Cite sources when referenced. Prefer active voice.")}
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
              {ui("Save instructions")}</Button>
          </div>
        </div>
      )}

      {canManage && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-foreground">
                {ui("Invite by email")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {ui("Members with a SomVerba account are added instantly. New emails get a pending invitation they can accept after signing up (valid for 30 days).")}</p>
            </div>
            {billing && (
              <Link
                href={`/dashboard/workspace/billing?workspaceId=${encodeURIComponent(workspace._id)}`}
                className={
                  billing.seatsInUse >= billing.seatLimit
                    ? "rounded-full bg-destructive/10 px-3 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/15"
                    : "rounded-full bg-muted px-3 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted/70"
                }
              >
                {billing.seatsInUse} / {billing.seatLimit}{ui(" seats")}</Link>
            )}
          </div>
          {billing && billing.seatsInUse >= billing.seatLimit && (
            <p className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {ui("Seat limit reached.")}{" "}
              <Link
                href={`/dashboard/workspace/billing?workspaceId=${encodeURIComponent(workspace._id)}`}
                className="font-medium underline underline-offset-4"
              >
                {ui("Upgrade the plan")}</Link>{" "}
              {ui("or remove a member to invite more.")}</p>
          )}
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
            <Input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder={ui("teammate@example.com")}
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
              <option value="viewer">{ui("Viewer")}</option>
              <option value="editor">{ui("Editor")}</option>
              <option value="admin">{ui("Admin")}</option>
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
              {ui("Invite")}</Button>
          </div>
        </div>
      )}

      {canManage && pendingInvites && pendingInvites.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-semibold text-foreground">
            {ui("Pending invitations")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {pendingInvites.length}{ui(" invitation")}{pendingInvites.length === 1 ? "" : "s"}{ui(" awaiting acceptance.")}</p>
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
                      {inv.role}{ui(" · expires in ")}{expiresIn}{ui(" day")}{expiresIn === 1 ? "" : "s"}
                      {inv.invitedByName ? ` · from ${inv.invitedByName}` : ""}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void onRevokeInvite(inv._id, inv.email)}
                  >
                    <Trash2 className="size-4" />
                    {ui("Revoke")}</Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div>
            <p className="text-sm font-semibold text-foreground">{ui("Members")}</p>
            <p className="text-xs text-muted-foreground">
              {members === undefined
                ? ui("Loading…")
                : `${members.length} ${members.length === 1 ? "person" : "people"}`}
            </p>
          </div>
        </div>
        {members === undefined ? (
          <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />{ui(" Loading members…")}</div>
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
                      errorMessage(err, "Failed."),
                    );
                  }
                }}
                onRemove={async () => {
                  if (
                    !(await confirmAction(`Remove ${m.email ?? m.name ?? "this member"} from the workspace?`))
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
                      errorMessage(err, "Failed."),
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
            {ui("Danger zone")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {ui("Deleting a workspace also deletes every document, version, and membership inside it. Personal workspaces can't be deleted from here.")}</p>
          <Button
            variant="outline"
            className="mt-4 border-destructive text-destructive hover:bg-destructive/10"
            onClick={() => void onDelete()}
          >
            <Trash2 className="size-4" />{ui(" Delete workspace")}</Button>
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
  const ui = useUiText();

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
            <option value="viewer">{ui("Viewer")}</option>
            <option value="editor">{ui("Editor")}</option>
            <option value="admin">{ui("Admin")}</option>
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
            aria-label={ui("Remove member")}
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
