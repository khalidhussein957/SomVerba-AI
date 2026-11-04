"use client";
import {confirmAction} from "@/lib/app-dialogs";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/workspace-api";
import type { Id } from "../../../../../../../shared/ids";
type FunctionReturnType<T> = T extends { _result?: infer R } ? R : never;
import {useOperationMutation as useMutation,useOperationQuery as useQuery} from "@/lib/postgres/operations";
import {
  Building2,
  Calendar,
  ChartBar,
  ClipboardList,
  ExternalLink,
  Loader2,
  Plus,
  Save,
  Trash2,
  UserMinus,
  UserPlus,
} from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNow } from "@/hooks/use-now";
import { cn, errorMessage } from "@/lib/utils";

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

// Client-side mirror of `server/postgres/institutions.ts role order`,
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
  const ui = useUiText();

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
      toast.error(errorMessage(err, "Create failed."));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-5 py-8 sm:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
            {ui("Organization")}</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            {active?.name ?? "Universities, schools & institutions"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {ui("Group many workspaces under a single institutional umbrella. Faculty create workspaces for their classes; supervisors read across all of them.")}</p>
        </div>
        <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
          <Plus className="size-4" />
          {showCreate ? ui("Cancel") : ui("New organization")}
        </Button>
      </header>

      {showCreate && (
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
          <p className="text-sm font-semibold">{ui("Create an organization")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {ui("You'll be added as its first org admin.")}</p>
          <div className="mt-4 grid gap-3">
            <Input
              placeholder={ui("Name (e.g. Harvard Law School)")}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs">
                <span className="text-muted-foreground">
                  {ui("Slug — 3–40 lowercase chars, no leading dash")}</span>
                <Input
                  placeholder={ui("e.g. harvard-law")}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                />
              </label>
              <label className="grid gap-1 text-xs">
                <span className="text-muted-foreground">
                  {ui("Email domain — reserved for future auto-join")}</span>
                <Input
                  placeholder={ui("e.g. harvard.edu")}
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
                {ui("Create organization")}</Button>
            </div>
          </div>
        </div>
      )}

      {organizations === undefined ? (
        <Loading />
      ) : organizations.length === 0 ? (
        <EmptyState
          title={ui("No organizations yet")}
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
  const ui = useUiText();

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
  const revokeInvitation = useMutation(api.organizations.revokeInvitation);
  const now = useNow();
  const pendingInvites = useQuery(
    api.organizations.listInvitations,
    isAdmin ? { organizationId: organization._id, now } : "skip",
  );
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
    invitationId: Id<"organizationInvitations">,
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
      !(await confirmAction(`Demote ${displayLabel} to ${ROLE_LABEL[newRole]}?`))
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
      toast.error(errorMessage(err, "Failed."));
    }
  };

  const onRemove = async (
    memberUserId: Id<"users">,
    displayLabel: string,
  ) => {
    if (!(await confirmAction(`Remove ${displayLabel} from the organization?`)))
      return;
    try {
      await removeMember({
        organizationId: organization._id,
        userId: memberUserId,
      });
      toast.success("Member removed.");
    } catch (err) {
      toast.error(errorMessage(err, "Failed."));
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
      toast.error(errorMessage(err, "Save failed."));
    } finally {
      setSavingPrompt(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label={ui("Your role")} value={ROLE_LABEL[organization.role]} />
        <StatCard label={ui("Members")} value={organization.memberCount} />
        <StatCard label={ui("Workspaces")} value={organization.workspaceCount} />
        <StatCard label={ui("Domain")} value={organization.emailDomain ?? "—"} />
      </div>

      {isAdmin && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-semibold">{ui("Organization AI instructions")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {ui("Prepended to every AI request from workspaces attached to this org (stacked BEFORE the workspace's own prompt so institution rules take priority). Great for university-wide style guides + honor-code reminders.")}</p>
          <textarea
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            placeholder={ui("e.g. Use Chicago citation style. Never fabricate quotations.")}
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
              {ui("Save")}</Button>
          </div>
        </div>
      )}

      {isAdmin && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-semibold">{ui("Invite members")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {ui("They join once they accept — people without an account yet see the invitation after signing up with that email. Roles: student (owns workspaces), faculty (creates them), supervisor (read-only across the org), org admin (full control).")}</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
            <Input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder={ui("member@example.com")}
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
              {ui("Invite")}</Button>
          </div>
        </div>
      )}

      {isAdmin && pendingInvites && pendingInvites.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-semibold">{ui("Pending invitations")}</p>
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
                    <p className="truncate text-sm font-medium">{inv.email}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {ROLE_LABEL[inv.role]}
                      {inv.assignmentTitle ? ` · ${inv.assignmentTitle}` : ""}
                      {` · expires in ${expiresIn} day${expiresIn === 1 ? "" : "s"}`}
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
        <div className="border-b border-border px-5 py-3">
          <p className="text-sm font-semibold">{ui("Members")}</p>
          <p className="text-xs text-muted-foreground">
            {members === undefined
              ? ui("Loading…")
              : `${members.length} ${members.length === 1 ? "person" : "people"}`}
          </p>
        </div>
        {members === undefined ? (
          <div
            aria-busy
            className="flex items-center gap-2 p-6 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 animate-spin" />{ui(" Loading…")}</div>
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
                      aria-label={ui("Remove member")}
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
            <p className="text-sm font-semibold">{ui("Workspaces")}</p>
            <p className="text-xs text-muted-foreground">
              {workspaces === undefined
                ? ui("Loading…")
                : `${workspaces.length} ${workspaces.length === 1 ? "workspace" : "workspaces"} attached to this organization`}
            </p>
          </div>
          {workspaces === undefined ? (
            <div
              aria-busy
              className="flex items-center gap-2 p-6 text-sm text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" />{ui(" Loading workspaces…")}</div>
          ) : workspaces.length === 0 ? (
            <p className="p-6 text-center text-xs italic text-muted-foreground">
              {ui("No workspaces attached yet. From a team workspace's settings, an org admin can attach it here via")}{" "}
              <code>{ui("api.organizations.attachWorkspace")}</code>.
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
                      {ui("Owner: ")}{w.ownerName ?? "—"}
                    </p>
                  </div>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {w.personal ? ui("Personal") : ui("Team")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {canBrowseWorkspaces && (
        <AssignmentsSection organizationId={organization._id} />
      )}

      {canBrowseWorkspaces && (
        <AnalyticsSection organizationId={organization._id} />
      )}

      <StudentAssignmentsPanel organizationId={organization._id} />
    </div>
  );
}

function AssignmentsSection({
  organizationId,
}: {
  organizationId: Id<"organizations">;
}) {
  const ui = useUiText();

  const assignments = useQuery(api.assignments.listForOrganization, {
    organizationId,
  });
  const myDocs = useQuery(api.documents.list, {});
  const createAssignment = useMutation(api.assignments.createAssignment);
  const deleteAssignment = useMutation(api.assignments.deleteAssignment);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [templateDocId, setTemplateDocId] = useState<string>("");
  const [creating, setCreating] = useState(false);

  const onCreate = async () => {
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      toast.error("Title required.");
      return;
    }
    setCreating(true);
    try {
      const parsedDue =
        dueDate.length > 0 ? new Date(dueDate).getTime() : undefined;
      await createAssignment({
        organizationId,
        title: trimmed,
        description:
          description.trim().length > 0 ? description.trim() : undefined,
        dueDate:
          parsedDue !== undefined && Number.isFinite(parsedDue)
            ? parsedDue
            : undefined,
        templateDocumentId:
          templateDocId.length > 0
            ? (templateDocId as Id<"documents">)
            : undefined,
      });
      setTitle("");
      setDescription("");
      setDueDate("");
      setTemplateDocId("");
      setShowCreate(false);
      toast.success("Assignment created.");
    } catch (err) {
      toast.error(errorMessage(err, "Create failed."));
    } finally {
      setCreating(false);
    }
  };

  const onDelete = async (
    assignmentId: Id<"assignments">,
    displayTitle: string,
  ) => {
    if (
      !(await confirmAction(`Delete “${displayTitle}”? Student workspaces will be preserved.`))
    )
      return;
    try {
      await deleteAssignment({ assignmentId });
      toast.success("Assignment deleted.");
    } catch (err) {
      toast.error(errorMessage(err, "Delete failed."));
    }
  };

  return (
    <section className="rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div className="flex items-center gap-2">
          <ClipboardList className="size-4 text-primary" />
          <p className="text-sm font-semibold">{ui("Assignments")}</p>
        </div>
        <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
          <Plus className="size-4" />
          {showCreate ? ui("Cancel") : ui("New assignment")}
        </Button>
      </div>
      {showCreate && (
        <div className="grid gap-3 border-b border-border p-5">
          <Input
            placeholder={ui("Title (e.g. Essay 1)")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">
              {ui("Description / instructions (optional, max 2000 chars)")}</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder={ui("Prompt, rubric notes, etc.")}
              className="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground">
                {ui("Due date (optional, your local time)")}</span>
              <Input
                type="datetime-local"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground">
                {ui("Template document (optional)")}</span>
              <select
                value={templateDocId}
                onChange={(e) => setTemplateDocId(e.target.value)}
                className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">{ui("(none — start blank)")}</option>
                {myDocs?.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.title || "Untitled"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div>
            <Button onClick={() => void onCreate()} disabled={creating}>
              {creating ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
              {ui("Create")}</Button>
          </div>
        </div>
      )}
      {assignments === undefined ? (
        <div
          aria-busy
          className="flex items-center gap-2 p-6 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />{ui(" Loading assignments…")}</div>
      ) : assignments.length === 0 ? (
        <p className="p-6 text-center text-xs italic text-muted-foreground">
          {ui("No assignments yet. Create one to auto-provision student workspaces from an optional template document.")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {assignments.map((a) => (
            <AssignmentRow
              key={a._id}
              assignment={a}
              onDelete={() => void onDelete(a._id, a.title)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function AssignmentRow({
  assignment,
  onDelete,
}: {
  assignment: {
    _id: Id<"assignments">;
    title: string;
    ownerName: string | null;
    dueDate?: number;
    studentCount: number;
  };
  onDelete: () => void;
}) {
  const ui = useUiText();

  const [expanded, setExpanded] = useState(false);
  const addStudent = useMutation(api.assignments.addStudent);
  const removeStudent = useMutation(api.assignments.removeStudent);
  const students = useQuery(
    api.assignments.listStudentsForAssignment,
    expanded ? { assignmentId: assignment._id } : "skip",
  );
  const [studentEmail, setStudentEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const now = useNow();

  const onAdd = async () => {
    const trimmed = studentEmail.trim();
    if (trimmed.length === 0) return;
    setAdding(true);
    try {
      const res = await addStudent({
        assignmentId: assignment._id,
        email: trimmed,
      });
      setStudentEmail("");
      toast.success(
        res.invitationId
          ? `Invitation sent — ${trimmed} is enrolled once they accept.`
          : "Student added.",
      );
    } catch (err) {
      toast.error(errorMessage(err, "Add failed."));
    } finally {
      setAdding(false);
    }
  };

  const overdue =
    assignment.dueDate !== undefined && assignment.dueDate < now;

  // Stable per-row remove handler — avoids a fresh async IIFE per
  // render for every student in the roster (review fix P1 #21 /
  // duplicate of the same anti-pattern flagged in 9.3.1).
  const onRemoveStudent = async (
    studentAssignmentId: Id<"studentAssignments">,
    displayLabel: string,
  ) => {
    if (
      !(await confirmAction(`Remove ${displayLabel} from the assignment? Their workspace will be preserved.`))
    )
      return;
    try {
      await removeStudent({ studentAssignmentId });
      toast.success("Removed.");
    } catch (err) {
      toast.error(errorMessage(err, "Failed."));
    }
  };

  const rosterId = `assignment-${assignment._id}-roster`;
  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={rosterId}
          className="min-w-0 flex-1 text-left"
        >
          <p className="truncate text-sm font-medium">{assignment.title}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {assignment.ownerName ? `by ${assignment.ownerName} · ` : ""}
            {assignment.studentCount}{ui(" student")}{assignment.studentCount === 1 ? "" : "s"}
            {assignment.dueDate !== undefined && (
              <>
                {" · "}
                <span className={overdue ? "text-destructive" : ""}>
                  <Calendar className="mr-1 inline size-3" />
                  {ui("Due ")}{formatDueDate(assignment.dueDate)}
                </span>
              </>
            )}
          </p>
        </button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={ui("Delete assignment")}
          onClick={onDelete}
          className="text-destructive hover:bg-destructive/10"
        >
          <Trash2 className="size-4" />
        </Button>
      </div>
      {expanded && (
        <div
          id={rosterId}
          className="mt-3 rounded-md border border-border bg-background p-3"
        >
          <div className="flex flex-wrap gap-2">
            <Input
              type="email"
              placeholder={ui("student@example.com")}
              value={studentEmail}
              onChange={(e) => setStudentEmail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void onAdd();
              }}
              className="flex-1 min-w-0"
            />
            <Button
              size="sm"
              onClick={() => void onAdd()}
              disabled={adding}
            >
              {adding && <Loader2 className="size-4 animate-spin" />}
              <UserPlus className="size-4" />
              {ui("Add student")}</Button>
          </div>
          {students === undefined ? (
            <p className="mt-3 text-xs text-muted-foreground">{ui("Loading…")}</p>
          ) : students.length === 0 ? (
            <p className="mt-3 text-xs italic text-muted-foreground">
              {ui("No students on this assignment yet.")}</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {students.map((s) => (
                <li
                  key={s._id}
                  className="flex items-center justify-between gap-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {s.studentName ?? s.studentEmail ?? "Unnamed"}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {ui("Status: ")}{s.status}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Link
                      href={
                        s.documentId
                          ? `/dashboard/documents/${s.documentId}`
                          : "/dashboard/workspace"
                      }
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                    >
                      {ui("Open ")}<ExternalLink className="size-3" />
                    </Link>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={ui("Remove from assignment")}
                      onClick={() =>
                        void onRemoveStudent(
                          s._id,
                          s.studentEmail ?? s.studentName ?? "this student",
                        )
                      }
                      className="text-destructive hover:bg-destructive/10"
                    >
                      <UserMinus className="size-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

function AnalyticsSection({
  organizationId,
}: {
  organizationId: Id<"organizations">;
}) {
  const ui = useUiText();

  // Widen the tick to 5 minutes: the query aggregates up to 100k
  // rows per org so refetching every minute would sustain a lot of
  // read load. Review fix P1 #30.
  const now = useNow(5 * 60_000);
  const data = useQuery(api.institutionalAnalytics.forOrganization, {
    organizationId,
    now,
  });

  return (
    <section className="rounded-2xl border border-border bg-card">
      <div className="flex items-center gap-2 border-b border-border px-5 py-3">
        <ChartBar className="size-4 text-primary" />
        <p className="text-sm font-semibold">
          {ui("Institutional analytics")}{data ? ` · ${data.monthKey}` : ""}
        </p>
      </div>
      {data === undefined ? (
        <div
          aria-busy
          className="flex items-center gap-2 p-6 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />{ui(" Aggregating…")}</div>
      ) : (
        <div className="grid gap-4 p-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label={ui("Workspaces")} value={data.workspaceCount} />
            <StatCard label={ui("Members")} value={data.memberCount} />
            <StatCard label={ui("Docs (this month)")} value={data.totals.docsAuthored} />
            <StatCard label={ui("AI reqs")} value={data.totals.aiRequests} />
          </div>
          {data.assignments.length === 0 &&
          data.perMember.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-center text-xs italic text-muted-foreground">
              {ui("No activity to summarize yet.")}</p>
          ) : (
            <>
              {data.assignments.length > 0 && (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full text-sm">
                    <caption className="sr-only">
                      {ui("Assignment progress")}</caption>
                    <thead>
                      <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                        <th scope="col" className="px-3 py-2 text-left">
                          {ui("Assignment")}</th>
                        <th scope="col" className="px-3 py-2 text-right">
                          {ui("Students")}</th>
                        <th
                          scope="col"
                          className="px-3 py-2 text-right"
                          title={ui("Includes graded")}
                        >
                          {ui("Submitted*")}</th>
                        <th scope="col" className="px-3 py-2 text-right">
                          {ui("Graded")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.assignments.map((a) => (
                        <tr key={a._id}>
                          <td className="px-3 py-2">
                            <p className="truncate font-medium">{a.title}</p>
                            {a.ownerName && (
                              <p className="truncate text-[11px] text-muted-foreground">
                                {ui("by ")}{a.ownerName}
                                {a.overdue ? ui(" · overdue") : ""}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {a.studentCount}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {a.submittedCount}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {a.gradedCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="px-3 pb-2 pt-1 text-[10px] text-muted-foreground">
                    {ui("*Submitted count includes graded work.")}</p>
                </div>
              )}
              {data.perMember.length > 0 && (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full text-sm">
                    <caption className="sr-only">
                      {ui("Activity by member this month")}</caption>
                    <thead>
                      <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                        <th scope="col" className="px-3 py-2 text-left">
                          {ui("Member")}</th>
                        <th scope="col" className="px-3 py-2 text-right">
                          {ui("Docs")}</th>
                        <th scope="col" className="px-3 py-2 text-right">
                          {ui("AI")}</th>
                        <th scope="col" className="px-3 py-2 text-right">
                          {ui("Comments")}</th>
                        <th scope="col" className="px-3 py-2 text-right">
                          {ui("Mentions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.perMember.map((m) => (
                        <tr key={m.userId}>
                          <td className="px-3 py-2">
                            <p className="truncate font-medium">
                              {m.name ?? m.email ?? "Unnamed"}
                            </p>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {m.docsAuthored}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {m.aiRequests}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {m.commentsPosted}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {m.mentionsReceived}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Panel that shows the caller's own assigned work, scoped to the
 * currently-selected organization so a student in multiple orgs
 * doesn't see mixed assignments in one panel. Review fix P1 #22.
 */
function StudentAssignmentsPanel({
  organizationId,
}: {
  organizationId: Id<"organizations">;
}) {
  const ui = useUiText();

  const mine = useQuery(api.assignments.listMine, { organizationId });
  const updateStatus = useMutation(api.assignments.updateStatus);
  if (mine === undefined || mine.length === 0) return null;
  const onSubmit = async (id: Id<"studentAssignments">) => {
    try {
      await updateStatus({ studentAssignmentId: id, status: "submitted" });
      toast.success("Submitted.");
    } catch (err) {
      toast.error(errorMessage(err, "Failed."));
    }
  };
  return (
    <section className="rounded-2xl border border-border bg-card">
      <div className="border-b border-border px-5 py-3">
        <p className="text-sm font-semibold">{ui("Your assignments")}</p>
        <p className="text-xs text-muted-foreground">
          {mine.length}{" "}
          {mine.length === 1 ? ui("assignment") : ui("assignments")}{ui(" in flight")}</p>
      </div>
      <ul className="divide-y divide-border">
        {mine.map((a) => (
          <li
            key={a._id}
            className="flex items-center justify-between gap-3 px-5 py-3"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{a.title}</p>
              <p className="truncate text-[11px] text-muted-foreground">
                {ui("Status: ")}{a.status}
                {a.dueDate ? ` · due ${formatDueDate(a.dueDate)}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href={
                  a.documentId
                    ? `/dashboard/documents/${a.documentId}`
                    : "/dashboard/workspace"
                }
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                {ui("Open ")}<ExternalLink className="size-3" />
              </Link>
              {a.status !== "submitted" && a.status !== "graded" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void onSubmit(a._id)}
                >
                  {ui("Submit")}</Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function formatDueDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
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
  const ui = useUiText();

  return (
    <div
      aria-busy
      className="flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" />{ui(" Loading organizations…")}</div>
  );
}
