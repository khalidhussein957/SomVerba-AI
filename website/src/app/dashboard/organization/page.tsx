"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { useMutation, useQuery } from "convex/react";
import {
  Building2,
  Loader2,
  Plus,
  Save,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Organization admin surface (Phase 9.3.1). Lists the orgs the
 * caller belongs to, with an inline create form. Selecting an org
 * shows its member roster + child workspaces; org admins get the
 * invite / role-change / attach-workspace controls.
 *
 * Regular team workspaces don't need an org, so this page is
 * discoverable but not blocking — most users will never open it.
 */

type OrgRole = "student" | "faculty" | "supervisor" | "orgAdmin";

// Client-side mirror of `convex/organizations.ts:ORG_ROLE_ORDER`,
// used for the demotion-confirm check. Kept short; if a future
// phase adds roles, extend both here and there.
const ORG_ROLE_ORDER: readonly OrgRole[] = [
  "student",
  "faculty",
  "supervisor",
  "orgAdmin",
];

type Organization = FunctionReturnType<
  typeof api.organizations.listMine
>[number];

const ROLE_LABEL: Record<OrgRole, string> = {
  student: "Student",
  faculty: "Faculty",
  supervisor: "Supervisor",
  orgAdmin: "Org Admin",
};

export default function OrganizationPage() {
  const organizations = useQuery(api.organizations.listMine);
  const createOrganization = useMutation(
    api.organizations.createOrganization,
  );
  const [selectedId, setSelectedId] = useState<Id<"organizations"> | null>(
    null,
  );
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [emailDomain, setEmailDomain] = useState("");

  // Default the selection to the first org once loaded so a
  // returning admin lands on their org without an extra click.
  const activeId =
    selectedId ??
    (organizations && organizations.length > 0 ? organizations[0]._id : null);
  const active = organizations?.find((o) => o._id === activeId) ?? null;

  const onCreate = async () => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      toast.error("Name required.");
      return;
    }
    setCreating(true);
    try {
      const id = await createOrganization({
        name: trimmed,
        slug: slug.trim().length > 0 ? slug.trim() : undefined,
        emailDomain:
          emailDomain.trim().length > 0 ? emailDomain.trim() : undefined,
      });
      setSelectedId(id);
      setShowCreate(false);
      setName("");
      setSlug("");
      setEmailDomain("");
      toast.success(`Created “${trimmed}”.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Create failed.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-5 py-8 sm:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
            Organization
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            {active?.name ?? "Universities, schools & institutions"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Group many workspaces under a single institutional umbrella.
            Faculty create workspaces for their classes; supervisors read
            across all of them.
          </p>
        </div>
        <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
          <Plus className="size-4" />
          {showCreate ? "Cancel" : "New organization"}
        </Button>
      </header>

      {showCreate && (
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
          <p className="text-sm font-semibold">Create an organization</p>
          <p className="mt-1 text-xs text-muted-foreground">
            You&apos;ll be added as its first org admin.
          </p>
          <div className="mt-4 grid gap-3">
            <Input
              placeholder="Name (e.g. Harvard Law School)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs">
                <span className="text-muted-foreground">
                  Slug — 3–40 lowercase chars, no leading dash
                </span>
                <Input
                  placeholder="e.g. harvard-law"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                />
              </label>
              <label className="grid gap-1 text-xs">
                <span className="text-muted-foreground">
                  Email domain — reserved for future auto-join
                </span>
                <Input
                  placeholder="e.g. harvard.edu"
                  value={emailDomain}
                  onChange={(e) => setEmailDomain(e.target.value)}
                />
              </label>
            </div>
            <div>
              <Button onClick={() => void onCreate()} disabled={creating}>
                {creating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}
                Create organization
              </Button>
            </div>
          </div>
        </div>
      )}

      {organizations === undefined ? (
        <Loading />
      ) : organizations.length === 0 ? (
        <EmptyState
          title="No organizations yet"
          body="Create one to roll many workspaces under a shared identity — universities, schools, or teams big enough to need faculty + student roles."
        />
      ) : (
        <>
          {organizations.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {organizations.map((o) => (
                <button
                  key={o._id}
                  type="button"
                  onClick={() => setSelectedId(o._id)}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition",
                    o._id === activeId
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-muted",
                  )}
                >
                  <Building2 className="size-3.5" />
                  {o.name}
                </button>
              ))}
            </div>
          )}

          {active && <OrganizationDetail key={active._id} organization={active} />}
        </>
      )}
    </div>
  );
}

function OrganizationDetail({ organization }: { organization: Organization }) {
  const isAdmin = organization.role === "orgAdmin";
  const canBrowseWorkspaces =
    organization.role === "orgAdmin" ||
    organization.role === "faculty" ||
    organization.role === "supervisor";
  const members = useQuery(api.organizations.listMembers, {
    organizationId: organization._id,
  });
  const workspaces = useQuery(
    api.organizations.listWorkspaces,
    canBrowseWorkspaces ? { organizationId: organization._id } : "skip",
  );
  const inviteMember = useMutation(api.organizations.inviteMember);
  const setMemberRole = useMutation(api.organizations.setMemberRole);
  const removeMember = useMutation(api.organizations.removeMember);
  const updateOrganization = useMutation(
    api.organizations.updateOrganization,
  );

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrgRole>("student");
  const [inviting, setInviting] = useState(false);
  const [promptDraft, setPromptDraft] = useState(
    organization.systemPrompt ?? "",
  );
  const [savingPrompt, setSavingPrompt] = useState(false);

  const onInvite = async () => {
    const trimmed = inviteEmail.trim();
    if (trimmed.length === 0) {
      toast.error("Email required.");
      return;
    }
    setInviting(true);
    try {
      const res = await inviteMember({
        organizationId: organization._id,
        email: trimmed,
        role: inviteRole,
      });
      toast.success(res.updated ? "Role updated." : `Invited ${trimmed}.`);
      setInviteEmail("");
    } catch (err) {
      // Strip the ERR_NO_ACCOUNT: prefix the server emits so users
      // don't see the raw error code in their toast. Review fix #21.
      let msg = err instanceof Error ? err.message : "Invite failed.";
      if (msg.startsWith("ERR_NO_ACCOUNT:")) {
        msg = msg.slice("ERR_NO_ACCOUNT:".length).trim();
      }
      toast.error(msg);
    } finally {
      setInviting(false);
    }
  };

  // Stable per-row callback for the role select — one closure per
  // component render instead of a fresh one per row. Review fix #18.
  const onChangeRole = async (
    memberUserId: Id<"users">,
    newRole: OrgRole,
    currentRole: OrgRole,
    displayLabel: string,
  ) => {
    // Confirm demotions — role escalations are one-click, downgrades
    // aren't. Prevents an admin from accidentally demoting a
    // supervisor by opening the wrong dropdown. Review fix #19.
    const isDemotion = ORG_ROLE_ORDER.indexOf(newRole) < ORG_ROLE_ORDER.indexOf(currentRole);
    if (
      isDemotion &&
      !window.confirm(
        `Demote ${displayLabel} to ${ROLE_LABEL[newRole]}?`,
      )
    ) {
      return;
    }
    try {
      await setMemberRole({
        organizationId: organization._id,
        userId: memberUserId,
        role: newRole,
      });
      toast.success("Role updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed.");
    }
  };

  const onRemove = async (
    memberUserId: Id<"users">,
    displayLabel: string,
  ) => {
    if (!window.confirm(`Remove ${displayLabel} from the organization?`))
      return;
    try {
      await removeMember({
        organizationId: organization._id,
        userId: memberUserId,
      });
      toast.success("Member removed.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed.");
    }
  };

  const onSavePrompt = async () => {
    setSavingPrompt(true);
    try {
      await updateOrganization({
        organizationId: organization._id,
        systemPrompt: promptDraft,
      });
      toast.success("Organization instructions saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSavingPrompt(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Your role" value={ROLE_LABEL[organization.role]} />
        <StatCard label="Members" value={organization.memberCount} />
        <StatCard label="Workspaces" value={organization.workspaceCount} />
        <StatCard label="Domain" value={organization.emailDomain ?? "—"} />
      </div>

      {isAdmin && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-semibold">Organization AI instructions</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Prepended to every AI request from workspaces attached to
            this org (stacked BEFORE the workspace&apos;s own prompt so
            institution rules take priority). Great for university-wide
            style guides + honor-code reminders.
          </p>
          <textarea
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            placeholder="e.g. Use Chicago citation style. Never fabricate quotations."
            maxLength={2000}
            rows={4}
            className="mt-3 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          <div className="mt-2 flex items-center justify-between">
            <p className="text-[11px] text-muted-foreground">
              {promptDraft.length} / 2000
            </p>
            <Button
              size="sm"
              onClick={() => void onSavePrompt()}
              disabled={
                savingPrompt ||
                promptDraft === (organization.systemPrompt ?? "")
              }
            >
              {savingPrompt ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}
              Save
            </Button>
          </div>
        </div>
      )}

      {isAdmin && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-semibold">Invite members</p>
          <p className="mt-1 text-xs text-muted-foreground">
            The user must have a SomVerba account already. Roles: student
            (owns workspaces), faculty (creates them), supervisor
            (read-only across the org), org admin (full control).
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
            <Input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="member@example.com"
              onKeyDown={(e) => {
                if (e.key === "Enter") void onInvite();
              }}
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as OrgRole)}
              className="rounded-md border border-input bg-background px-3 text-sm"
            >
              {(Object.keys(ROLE_LABEL) as OrgRole[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
            <Button onClick={() => void onInvite()} disabled={inviting}>
              {inviting && <Loader2 className="size-4 animate-spin" />}
              <UserPlus className="size-4" />
              Invite
            </Button>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card">
        <div className="border-b border-border px-5 py-3">
          <p className="text-sm font-semibold">Members</p>
          <p className="text-xs text-muted-foreground">
            {members === undefined
              ? "Loading…"
              : `${members.length} ${members.length === 1 ? "person" : "people"}`}
          </p>
        </div>
        {members === undefined ? (
          <div
            aria-busy
            className="flex items-center gap-2 p-6 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {members.map((m) => (
              <li
                key={m._id}
                className="flex items-center justify-between gap-4 px-5 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {m.name ?? "Unnamed"}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {m.email ?? "no email"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {isAdmin ? (
                    <select
                      value={m.role}
                      onChange={(e) =>
                        void onChangeRole(
                          m.userId,
                          e.target.value as OrgRole,
                          m.role,
                          m.email ?? m.name ?? "this member",
                        )
                      }
                      className="rounded-md border border-input bg-background px-2 py-1 text-xs"
                    >
                      {(Object.keys(ROLE_LABEL) as OrgRole[]).map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      {ROLE_LABEL[m.role]}
                    </span>
                  )}
                  {isAdmin && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Remove member"
                      onClick={() =>
                        void onRemove(
                          m.userId,
                          m.email ?? m.name ?? "this member",
                        )
                      }
                      className="text-destructive hover:bg-destructive/10"
                    >
                      <UserMinus className="size-4" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canBrowseWorkspaces && (
        <div className="rounded-2xl border border-border bg-card">
          <div className="border-b border-border px-5 py-3">
            <p className="text-sm font-semibold">Workspaces</p>
            <p className="text-xs text-muted-foreground">
              {workspaces === undefined
                ? "Loading…"
                : `${workspaces.length} ${workspaces.length === 1 ? "workspace" : "workspaces"} attached to this organization`}
            </p>
          </div>
          {workspaces === undefined ? (
            <div
              aria-busy
              className="flex items-center gap-2 p-6 text-sm text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" /> Loading workspaces…
            </div>
          ) : workspaces.length === 0 ? (
            <p className="p-6 text-center text-xs italic text-muted-foreground">
              No workspaces attached yet. From a team workspace&apos;s
              settings, an org admin can attach it here via{" "}
              <code>api.organizations.attachWorkspace</code>.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {workspaces.map((w) => (
                <li
                  key={w._id}
                  className="flex items-center justify-between gap-4 px-5 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{w.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      Owner: {w.ownerName ?? "—"}
                    </p>
                  </div>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {w.personal ? "Personal" : "Team"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-background p-10 text-center">
      <Building2 className="mx-auto size-8 text-muted-foreground" />
      <p className="mt-4 font-semibold">{title}</p>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
    </div>
  );
}

function Loading() {
  return (
    <div
      aria-busy
      className="flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" /> Loading organizations…
    </div>
  );
}

