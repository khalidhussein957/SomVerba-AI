import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { enrollStudent } from "./assignments";

/**
 * Institutional organizations — Phase 9.3.1 foundation for
 * university / school / classroom tenants. An org sits above
 * `workspaces` and holds many of them; roles live in
 * `organizationMembers` and grant access to EVERY child workspace
 * without needing a per-workspace membership row.
 *
 * Role hierarchy (weakest → strongest):
 *   student     → owns one or more workspaces inside the org
 *   faculty     → creates + manages workspaces
 *   supervisor  → read-only across all workspaces in the org
 *   orgAdmin    → full control: members, settings, deletion
 *
 * NOTE on `listWorkspaces` scope (review fix #6): the schema
 * doc-comment used to promise faculty saw only workspaces they
 * owned an assignment for. That fine-grained gating is a Phase
 * 9.3.2 concern (assignment table + owner-scoped filter); this
 * batch lets faculty+ see every workspace in the org, matching
 * the query's actual behavior. Comment reconciled below.
 *
 * `resolveEffectiveWorkspaceRole` (Phase 9.3.2) is the composition
 * point where org-level roles will grant workspace access without
 * an explicit `workspaceMembers` row.
 */

export const ORG_ROLE_ORDER = [
  "student",
  "faculty",
  "supervisor",
  "orgAdmin",
] as const;
export type OrgRole = (typeof ORG_ROLE_ORDER)[number];

// Precomputed rank lookup — beats `.indexOf` on every check.
const ORG_ROLE_RANK: Record<OrgRole, number> = {
  student: 0,
  faculty: 1,
  supervisor: 2,
  orgAdmin: 3,
};

const orgRoleLiteral = v.union(
  v.literal("student"),
  v.literal("faculty"),
  v.literal("supervisor"),
  v.literal("orgAdmin"),
);

// Shared with workspaces.ts — both cap at 2000. Kept in sync via a
// straight assignment (no cross-file import to avoid circulars).
const ORG_SYSTEM_PROMPT_MAX = 2000;

// Slug: 3–40 chars, lowercase alphanum + dashes, no leading/trailing
// dash. Must match the copy in `createOrganization`. Review #13.
const SLUG_RX = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

// Email domain: bare host with valid per-label semantics — labels
// 1–63 chars, alphanum with internal dashes only, TLD ≥ 2 chars.
// Refuses `foo..bar.com`, `a-.example.com`. Review #14.
const EMAIL_DOMAIN_RX =
  /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

const orgShape = v.object({
  _id: v.id("organizations"),
  _creationTime: v.number(),
  name: v.string(),
  slug: v.optional(v.string()),
  emailDomain: v.optional(v.string()),
  systemPrompt: v.optional(v.string()),
  createdBy: v.id("users"),
  role: orgRoleLiteral,
  memberCount: v.number(),
  workspaceCount: v.number(),
});

// ─── Shared helpers (also used by workspaces + docs auth path) ─────

export async function getOrgMembership(
  ctx: QueryCtx | MutationCtx,
  organizationId: Id<"organizations">,
  userId: Id<"users">,
): Promise<Doc<"organizationMembers"> | null> {
  return await ctx.db
    .query("organizationMembers")
    .withIndex("by_organization_and_user", (q) =>
      q.eq("organizationId", organizationId).eq("userId", userId),
    )
    .unique();
}

export function orgRoleAtLeast(role: OrgRole, minimum: OrgRole): boolean {
  return ORG_ROLE_RANK[role] >= ORG_ROLE_RANK[minimum];
}

export async function requireOrgRole(
  ctx: QueryCtx | MutationCtx,
  organizationId: Id<"organizations">,
  minimum: OrgRole,
): Promise<{
  userId: Id<"users">;
  membership: Doc<"organizationMembers">;
}> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError("Not authenticated");
  const membership = await getOrgMembership(ctx, organizationId, userId);
  if (membership === null) throw new ConvexError("Not an org member");
  if (!orgRoleAtLeast(membership.role, minimum)) {
    throw new ConvexError(`Requires ${minimum} role`);
  }
  return { userId, membership };
}

/**
 * Counts the current admins in an org. Used by the last-admin
 * guards in `setMemberRole`, `removeMember`, and (review fix #1)
 * `inviteMember`'s patch branch — otherwise a sole orgAdmin could
 * silently self-demote by re-inviting themselves at a lower role.
 */
export async function countOrgAdmins(
  ctx: QueryCtx | MutationCtx,
  organizationId: Id<"organizations">,
  excludeUserId?: Id<"users">,
): Promise<number> {
  const rows = await ctx.db
    .query("organizationMembers")
    .withIndex("by_organization", (q) =>
      q.eq("organizationId", organizationId),
    )
    .take(500);
  return rows.filter(
    (r) =>
      r.role === "orgAdmin" &&
      (excludeUserId === undefined || r.userId !== excludeUserId),
  ).length;
}

// ─── Public queries ────────────────────────────────────────────────

export const listMine = query({
  args: {},
  returns: v.array(orgShape),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const memberships = await ctx.db
      .query("organizationMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(50);
    // Denormalized `memberCount` + `workspaceCount` on the org row
    // let us avoid the per-org O(N) scan the previous impl needed.
    // Review fixes #8 + #9 — no more silent 500-cap in the numbers
    // and no unbounded re-invalidation on every roster change.
    const rows = await Promise.all(
      memberships.map(async (m) => {
        const org = await ctx.db.get(m.organizationId);
        if (org === null) return null;
        return {
          _id: org._id,
          _creationTime: org._creationTime,
          name: org.name,
          slug: org.slug,
          emailDomain: org.emailDomain,
          systemPrompt: org.systemPrompt,
          createdBy: org.createdBy,
          role: m.role,
          memberCount: org.memberCount ?? 0,
          workspaceCount: org.workspaceCount ?? 0,
        };
      }),
    );
    return rows.filter(
      (r): r is NonNullable<typeof r> => r !== null,
    );
  },
});

export const listMembers = query({
  args: { organizationId: v.id("organizations") },
  returns: v.array(
    v.object({
      _id: v.id("organizationMembers"),
      _creationTime: v.number(),
      userId: v.id("users"),
      role: orgRoleLiteral,
      // Only populated for faculty+ callers. Students see the
      // roster without emails to keep PII in a university-scale
      // deployment from leaking. Review fix #7.
      email: v.union(v.string(), v.null()),
      name: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { organizationId }) => {
    const { membership } = await requireOrgRole(
      ctx,
      organizationId,
      "student",
    );
    const canSeeEmails = orgRoleAtLeast(membership.role, "faculty");
    const rows = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(500);
    return await Promise.all(
      rows.map(async (m) => {
        const user = await ctx.db.get(m.userId);
        return {
          _id: m._id,
          _creationTime: m._creationTime,
          userId: m.userId,
          role: m.role,
          email: canSeeEmails ? (user?.email ?? null) : null,
          name: user?.name ?? null,
        };
      }),
    );
  },
});

export const listWorkspaces = query({
  args: { organizationId: v.id("organizations") },
  returns: v.array(
    v.object({
      _id: v.id("workspaces"),
      _creationTime: v.number(),
      name: v.string(),
      personal: v.boolean(),
      ownerName: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { organizationId }) => {
    // Faculty+ see every attached workspace. Fine-grained
    // "assignment-owned only" filtering lands with the 9.3.2
    // assignment table. Review fix #6.
    await requireOrgRole(ctx, organizationId, "faculty");
    const rows = await ctx.db
      .query("workspaces")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(500);
    return await Promise.all(
      rows.map(async (w) => {
        const owner = await ctx.db.get(w.ownerUserId);
        return {
          _id: w._id,
          _creationTime: w._creationTime,
          name: w.name,
          personal: w.personal,
          ownerName: owner?.name ?? owner?.email ?? null,
        };
      }),
    );
  },
});

// ─── Mutations ─────────────────────────────────────────────────────

export const createOrganization = mutation({
  args: {
    name: v.string(),
    slug: v.optional(v.string()),
    emailDomain: v.optional(v.string()),
  },
  returns: v.id("organizations"),
  handler: async (ctx, { name, slug, emailDomain }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const trimmedName = name.trim();
    if (trimmedName.length === 0 || trimmedName.length > 80) {
      throw new ConvexError("Name must be 1–80 characters.");
    }
    const normSlug = normalizeSlug(slug);
    if (normSlug !== undefined) {
      const existing = await ctx.db
        .query("organizations")
        .withIndex("by_slug", (q) => q.eq("slug", normSlug))
        .unique();
      if (existing !== null) throw new ConvexError("That slug is already taken.");
    }
    const normDomain = normalizeEmailDomain(emailDomain);
    if (normDomain !== undefined) {
      // Review fix #3 — enforce uniqueness so future auto-join
      // has an unambiguous org to match against.
      const existing = await ctx.db
        .query("organizations")
        .withIndex("by_domain", (q) => q.eq("emailDomain", normDomain))
        .unique();
      if (existing !== null) {
        throw new ConvexError("That email domain is already claimed by another organization.");
      }
    }
    const orgId = await ctx.db.insert("organizations", {
      name: trimmedName,
      slug: normSlug,
      emailDomain: normDomain,
      createdBy: userId,
      memberCount: 1,
      workspaceCount: 0,
    });
    await ctx.db.insert("organizationMembers", {
      organizationId: orgId,
      userId,
      role: "orgAdmin",
    });
    return orgId;
  },
});

export const inviteMember = mutation({
  args: {
    organizationId: v.id("organizations"),
    email: v.string(),
    role: orgRoleLiteral,
  },
  // Existing members get a role patch (`membershipId`); everyone else
  // gets a pending invitation (`invitationId`) they must accept on
  // /dashboard/invitations — nobody is added to an org without consent.
  returns: v.object({
    membershipId: v.optional(v.id("organizationMembers")),
    invitationId: v.optional(v.id("organizationInvitations")),
    updated: v.boolean(),
  }),
  handler: async (ctx, { organizationId, email, role }) => {
    const { userId: callerId } = await requireOrgRole(
      ctx,
      organizationId,
      "orgAdmin",
    );
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      throw new ConvexError("Enter a valid email address.");
    }
    const target = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();
    const existing =
      target === null
        ? null
        : await getOrgMembership(ctx, organizationId, target._id);
    if (target !== null && existing !== null) {
      // Review fix #1: patch branch was bypassing the last-admin
      // guard. Applying the same guard as `setMemberRole` here so
      // an orgAdmin can't re-invite themselves at a lower role and
      // orphan the org.
      if (existing.role === "orgAdmin" && role !== "orgAdmin") {
        const otherAdmins = await countOrgAdmins(
          ctx,
          organizationId,
          target._id,
        );
        if (otherAdmins === 0) {
          throw new ConvexError("Can't demote the last organization admin.");
        }
      }
      await ctx.db.patch(existing._id, { role });
      return { membershipId: existing._id, updated: true };
    }
    const invitationId = await upsertOrgInvitation(ctx, {
      organizationId,
      email: normalized,
      role,
      invitedBy: callerId,
    });
    return { invitationId, updated: false };
  },
});

// ─── Invitations (invitee side) ────────────────────────────────────

const ORG_INVITE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Create or refresh a pending org invitation. Keyed on
 * (org, email, assignmentId) so re-inviting bumps role + expiry
 * instead of stacking rows. Shared with `assignments.addStudent`.
 */
export async function upsertOrgInvitation(
  ctx: MutationCtx,
  args: {
    organizationId: Id<"organizations">;
    email: string;
    role: OrgRole;
    assignmentId?: Id<"assignments">;
    invitedBy: Id<"users">;
  },
): Promise<Id<"organizationInvitations">> {
  const now = Date.now();
  const prior = (
    await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organization_and_email", (q) =>
        q.eq("organizationId", args.organizationId).eq("email", args.email),
      )
      .take(100)
  ).find((r) => r.assignmentId === args.assignmentId);
  const fields = {
    role: args.role,
    invitedBy: args.invitedBy,
    createdAt: now,
    expiresAt: now + ORG_INVITE_TTL_MS,
  };
  if (prior !== undefined) {
    await ctx.db.patch(prior._id, fields);
    return prior._id;
  }
  return await ctx.db.insert("organizationInvitations", {
    organizationId: args.organizationId,
    email: args.email,
    assignmentId: args.assignmentId,
    ...fields,
  });
}

export const listMyInvitations = query({
  args: { now: v.number() },
  returns: v.array(
    v.object({
      _id: v.id("organizationInvitations"),
      organizationId: v.id("organizations"),
      organizationName: v.string(),
      role: orgRoleLiteral,
      assignmentTitle: v.union(v.string(), v.null()),
      invitedByName: v.union(v.string(), v.null()),
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx, { now }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const me = await ctx.db.get(userId);
    if (me === null || !me.email) return [];
    const email = me.email.toLowerCase();
    const rows = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_email", (q) => q.eq("email", email))
      .take(100);
    const hydrated = await Promise.all(
      rows
        .filter((r) => r.expiresAt > now)
        .map(async (r) => {
          const org = await ctx.db.get(r.organizationId);
          if (org === null) return null;
          const assignment =
            r.assignmentId === undefined
              ? null
              : await ctx.db.get(r.assignmentId);
          const inviter = await ctx.db.get(r.invitedBy);
          return {
            _id: r._id,
            organizationId: r.organizationId,
            organizationName: org.name,
            role: r.role,
            assignmentTitle: assignment?.title ?? null,
            invitedByName: inviter?.name ?? inviter?.email ?? null,
            expiresAt: r.expiresAt,
          };
        }),
    );
    return hydrated.filter((r): r is NonNullable<typeof r> => r !== null);
  },
});

// ─── Invitations (admin side) ──────────────────────────────────────

export const listInvitations = query({
  args: { organizationId: v.id("organizations"), now: v.number() },
  returns: v.array(
    v.object({
      _id: v.id("organizationInvitations"),
      email: v.string(),
      role: orgRoleLiteral,
      assignmentTitle: v.union(v.string(), v.null()),
      invitedByName: v.union(v.string(), v.null()),
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx, { organizationId, now }) => {
    await requireOrgRole(ctx, organizationId, "orgAdmin");
    const rows = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(200);
    return await Promise.all(
      rows
        .filter((r) => r.expiresAt > now)
        .map(async (r) => {
          const assignment =
            r.assignmentId === undefined
              ? null
              : await ctx.db.get(r.assignmentId);
          const inviter = await ctx.db.get(r.invitedBy);
          return {
            _id: r._id,
            email: r.email,
            role: r.role,
            assignmentTitle: assignment?.title ?? null,
            invitedByName: inviter?.name ?? inviter?.email ?? null,
            expiresAt: r.expiresAt,
          };
        }),
    );
  },
});

export const revokeInvitation = mutation({
  args: { invitationId: v.id("organizationInvitations") },
  returns: v.null(),
  handler: async (ctx, { invitationId }) => {
    const inv = await ctx.db.get(invitationId);
    if (inv === null) return null;
    await requireOrgRole(ctx, inv.organizationId, "orgAdmin");
    await ctx.db.delete(invitationId);
    return null;
  },
});

/**
 * Accept an org invitation: joins the org with the invited role and,
 * for assignment invites, provisions the submission workspace (what
 * `addStudent` used to do directly).
 */
export const acceptInvitation = mutation({
  args: { invitationId: v.id("organizationInvitations") },
  returns: v.object({
    organizationId: v.id("organizations"),
    workspaceId: v.optional(v.id("workspaces")),
  }),
  handler: async (ctx, { invitationId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const inv = await ctx.db.get(invitationId);
    if (inv === null) throw new ConvexError("Invitation not found");
    if (inv.expiresAt <= Date.now()) {
      throw new ConvexError("This invitation has expired.");
    }
    const me = await ctx.db.get(userId);
    if (me === null || !me.email) throw new ConvexError("Missing user record");
    if (me.email.toLowerCase() !== inv.email) {
      throw new ConvexError("Invitation was sent to a different email address.");
    }
    const org = await ctx.db.get(inv.organizationId);
    if (org === null) {
      await ctx.db.delete(invitationId);
      throw new ConvexError("That organization no longer exists.");
    }
    // Idempotent: an existing member keeps their current role.
    if ((await getOrgMembership(ctx, inv.organizationId, userId)) === null) {
      await ctx.db.insert("organizationMembers", {
        organizationId: inv.organizationId,
        userId,
        role: inv.role,
        invitedBy: inv.invitedBy,
      });
      await incrementOrgMemberCount(ctx, inv.organizationId, 1);
    }
    let workspaceId: Id<"workspaces"> | undefined;
    if (inv.assignmentId !== undefined) {
      const assignment = await ctx.db.get(inv.assignmentId);
      if (
        assignment !== null &&
        assignment.organizationId === inv.organizationId
      ) {
        const enrolled = await enrollStudent(
          ctx,
          assignment,
          userId,
          inv.invitedBy,
        );
        workspaceId = enrolled.workspaceId;
      }
    }
    await ctx.db.delete(invitationId);
    return { organizationId: inv.organizationId, workspaceId };
  },
});

export const declineInvitation = mutation({
  args: { invitationId: v.id("organizationInvitations") },
  returns: v.null(),
  handler: async (ctx, { invitationId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const inv = await ctx.db.get(invitationId);
    if (inv === null) return null;
    const me = await ctx.db.get(userId);
    // Silent no-op for someone else's invite — don't leak it exists.
    if (me?.email?.toLowerCase() !== inv.email) return null;
    await ctx.db.delete(invitationId);
    return null;
  },
});

export const setMemberRole = mutation({
  args: {
    organizationId: v.id("organizations"),
    userId: v.id("users"),
    role: orgRoleLiteral,
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, userId, role }) => {
    await requireOrgRole(ctx, organizationId, "orgAdmin");
    const target = await getOrgMembership(ctx, organizationId, userId);
    if (target === null) throw new ConvexError("Member not found");
    if (target.role === "orgAdmin" && role !== "orgAdmin") {
      const otherAdmins = await countOrgAdmins(ctx, organizationId, userId);
      if (otherAdmins === 0) {
        throw new ConvexError("Can't demote the last organization admin.");
      }
    }
    await ctx.db.patch(target._id, { role });
    return null;
  },
});

export const removeMember = mutation({
  args: {
    organizationId: v.id("organizations"),
    userId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, userId }) => {
    await requireOrgRole(ctx, organizationId, "orgAdmin");
    const target = await getOrgMembership(ctx, organizationId, userId);
    if (target === null) throw new ConvexError("Member not found");
    if (target.role === "orgAdmin") {
      const otherAdmins = await countOrgAdmins(ctx, organizationId, userId);
      if (otherAdmins === 0) {
        throw new ConvexError("Can't remove the last organization admin.");
      }
    }
    await ctx.db.delete(target._id);
    await incrementOrgMemberCount(ctx, organizationId, -1);
    return null;
  },
});

export const updateOrganization = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.optional(v.string()),
    systemPrompt: v.optional(v.string()),
    emailDomain: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { organizationId, name, systemPrompt, emailDomain },
  ) => {
    await requireOrgRole(ctx, organizationId, "orgAdmin");
    const patch: Partial<Doc<"organizations">> = {};
    if (name !== undefined) {
      const trimmed = name.trim();
      if (trimmed.length === 0 || trimmed.length > 80) {
        throw new ConvexError("Name must be 1–80 characters.");
      }
      patch.name = trimmed;
    }
    if (systemPrompt !== undefined) {
      // Review fix #10 + #11: trim before the length check so
      // trailing whitespace can't sneak past the cap, and store
      // the trimmed value (or undefined if it's now empty).
      const trimmed = systemPrompt.trim();
      if (trimmed.length > ORG_SYSTEM_PROMPT_MAX) {
        throw new ConvexError(`System prompt max ${ORG_SYSTEM_PROMPT_MAX} chars.`);
      }
      patch.systemPrompt = trimmed.length === 0 ? undefined : trimmed;
    }
    if (emailDomain !== undefined) {
      const norm = normalizeEmailDomain(emailDomain);
      if (norm === undefined) {
        patch.emailDomain = undefined;
      } else {
        // Enforce uniqueness — but allow the same org to keep its
        // current domain unchanged. Review fix #3.
        const existing = await ctx.db
          .query("organizations")
          .withIndex("by_domain", (q) => q.eq("emailDomain", norm))
          .unique();
        if (existing !== null && existing._id !== organizationId) {
          throw new ConvexError("That email domain is already claimed by another organization.");
        }
        patch.emailDomain = norm;
      }
    }
    if (Object.keys(patch).length === 0) return null;
    await ctx.db.patch(organizationId, patch);
    return null;
  },
});

/**
 * Link an existing workspace to this org. Both org-admin AND
 * workspace-admin are required so neither party can unilaterally
 * hand off / claim a workspace without the other's consent.
 *
 * Widens access: existing org supervisors / faculty will
 * immediately gain read access to the attached workspace once
 * the 9.3.2 effective-role resolver lands. The UI at
 * `/dashboard/organization` warns about this at attach time.
 */
export const attachWorkspace = mutation({
  args: {
    organizationId: v.id("organizations"),
    workspaceId: v.id("workspaces"),
  },
  returns: v.null(),
  handler: async (ctx, { organizationId, workspaceId }) => {
    const { userId } = await requireOrgRole(
      ctx,
      organizationId,
      "orgAdmin",
    );
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null) throw new ConvexError("Workspace not found");
    if (workspace.personal) {
      throw new ConvexError("Personal workspaces can't be attached to an org.");
    }
    const membership = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_and_user", (q) =>
        q.eq("workspaceId", workspaceId).eq("userId", userId),
      )
      .unique();
    if (membership === null || membership.role !== "admin") {
      throw new ConvexError(
        "You must be an admin of the workspace to attach it to an org.",
      );
    }
    if (workspace.organizationId === organizationId) return null;
    if (workspace.organizationId !== undefined) {
      throw new ConvexError(
        "Workspace already belongs to another organization — detach first.",
      );
    }
    await ctx.db.patch(workspaceId, { organizationId });
    await incrementOrgWorkspaceCount(ctx, organizationId, 1);
    return null;
  },
});

export const detachWorkspace = mutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null) throw new ConvexError("Workspace not found");
    if (workspace.organizationId === undefined) return null;
    const orgId = workspace.organizationId;
    const orgMembership = await getOrgMembership(ctx, orgId, userId);
    const wsMembership = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_and_user", (q) =>
        q.eq("workspaceId", workspaceId).eq("userId", userId),
      )
      .unique();
    const isOrgAdmin = orgMembership?.role === "orgAdmin";
    const isWorkspaceAdmin = wsMembership?.role === "admin";
    if (!isOrgAdmin && !isWorkspaceAdmin) {
      throw new ConvexError("Must be an org admin OR workspace admin to detach.");
    }
    await ctx.db.patch(workspaceId, { organizationId: undefined });
    await incrementOrgWorkspaceCount(ctx, orgId, -1);
    return null;
  },
});

/**
 * Delete an organization and cascade all its dependent state.
 * Workspaces are DETACHED (org link cleared) rather than deleted —
 * they may still be paid subscriptions with their own members
 * outside the org. Review fix #4.
 *
 * Runs the first batch inline; large orgs continue in scheduled
 * `continueDeleteOrganization` transactions. Memberships go first
 * (they're what grants access), the org row last.
 */
export const deleteOrganization = mutation({
  args: { organizationId: v.id("organizations") },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    await requireOrgRole(ctx, organizationId, "orgAdmin");
    if (await deleteOrganizationBatch(ctx, organizationId)) {
      await ctx.scheduler.runAfter(
        0,
        internal.organizations.continueDeleteOrganization,
        { organizationId },
      );
    }
    return null;
  },
});

export const continueDeleteOrganization = internalMutation({
  args: { organizationId: v.id("organizations") },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    if (await deleteOrganizationBatch(ctx, organizationId)) {
      await ctx.scheduler.runAfter(
        0,
        internal.organizations.continueDeleteOrganization,
        { organizationId },
      );
    }
    return null;
  },
});

const ORG_DELETE_BATCH = 200;

/** Deletes up to ORG_DELETE_BATCH rows of org state. Returns true
 *  while work remains (caller reschedules). */
async function deleteOrganizationBatch(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
): Promise<boolean> {
  let budget = ORG_DELETE_BATCH;
  const members = await ctx.db
    .query("organizationMembers")
    .withIndex("by_organization", (q) =>
      q.eq("organizationId", organizationId),
    )
    .take(budget);
  for (const m of members) await ctx.db.delete(m._id);
  budget -= members.length;
  if (budget <= 0) return true;
  const invites = await ctx.db
    .query("organizationInvitations")
    .withIndex("by_organization", (q) =>
      q.eq("organizationId", organizationId),
    )
    .take(budget);
  for (const i of invites) await ctx.db.delete(i._id);
  budget -= invites.length;
  if (budget <= 0) return true;
  // Assignments + their student links. The students' submission
  // workspaces are kept (detached below with the rest).
  const assignments = await ctx.db
    .query("assignments")
    .withIndex("by_organization", (q) =>
      q.eq("organizationId", organizationId),
    )
    .take(budget);
  for (const a of assignments) {
    const links = await ctx.db
      .query("studentAssignments")
      .withIndex("by_assignment", (q) => q.eq("assignmentId", a._id))
      .take(budget);
    for (const l of links) await ctx.db.delete(l._id);
    budget -= links.length;
    if (budget <= 0) return true;
    await ctx.db.delete(a._id);
    if (--budget <= 0) return true;
  }
  const workspaces = await ctx.db
    .query("workspaces")
    .withIndex("by_organization", (q) =>
      q.eq("organizationId", organizationId),
    )
    .take(budget);
  for (const w of workspaces) {
    await ctx.db.patch(w._id, { organizationId: undefined });
  }
  budget -= workspaces.length;
  if (budget <= 0) return true;
  if ((await ctx.db.get(organizationId)) !== null) {
    await ctx.db.delete(organizationId);
  }
  return false;
}

// ─── Helpers (private) ─────────────────────────────────────────────

function normalizeSlug(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return undefined;
  if (!SLUG_RX.test(trimmed)) {
    throw new ConvexError(
      "Slug must be 3–40 lowercase letters/numbers/dashes and can't start or end with a dash.",
    );
  }
  return trimmed;
}

function normalizeEmailDomain(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return undefined;
  if (!EMAIL_DOMAIN_RX.test(trimmed) || trimmed.length > 253) {
    throw new ConvexError(
      "Email domain must be a bare host with valid labels, e.g. harvard.edu",
    );
  }
  return trimmed;
}

export async function incrementOrgMemberCount(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  delta: number,
): Promise<void> {
  const org = await ctx.db.get(organizationId);
  if (org === null) return;
  const next = Math.max(0, (org.memberCount ?? 0) + delta);
  await ctx.db.patch(organizationId, { memberCount: next });
}

export async function incrementOrgWorkspaceCount(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  delta: number,
): Promise<void> {
  const org = await ctx.db.get(organizationId);
  if (org === null) return;
  const next = Math.max(0, (org.workspaceCount ?? 0) + delta);
  await ctx.db.patch(organizationId, { workspaceCount: next });
}
