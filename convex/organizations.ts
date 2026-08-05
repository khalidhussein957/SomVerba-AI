import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { noAccountError } from "./shared/errors";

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
  if (userId === null) throw new Error("Not authenticated");
  const membership = await getOrgMembership(ctx, organizationId, userId);
  if (membership === null) throw new Error("Not an org member");
  if (!orgRoleAtLeast(membership.role, minimum)) {
    throw new Error(`Requires ${minimum} role`);
  }
  return { userId, membership };
}

/**
 * Counts the current admins in an org. Used by the last-admin
 * guards in `setMemberRole`, `removeMember`, and (review fix #1)
 * `inviteMember`'s patch branch — otherwise a sole orgAdmin could
 * silently self-demote by re-inviting themselves at a lower role.
 */
async function countOrgAdmins(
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
    if (userId === null) throw new Error("Not authenticated");
    const trimmedName = name.trim();
    if (trimmedName.length === 0 || trimmedName.length > 80) {
      throw new Error("Name must be 1–80 characters.");
    }
    const normSlug = normalizeSlug(slug);
    if (normSlug !== undefined) {
      const existing = await ctx.db
        .query("organizations")
        .withIndex("by_slug", (q) => q.eq("slug", normSlug))
        .unique();
      if (existing !== null) throw new Error("That slug is already taken.");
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
        throw new Error("That email domain is already claimed by another organization.");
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

/**
 * Direct-add invitation for an existing SomVerba account. If the
 * target email has no account yet, throws `noAccountError()` and
 * the client is expected to fall back to
 * `organizationInvitations.invite` for a pending row that the
 * invitee accepts after signing up (Phase 9.3.4 flow).
 */
export const inviteMember = mutation({
  args: {
    organizationId: v.id("organizations"),
    email: v.string(),
    role: orgRoleLiteral,
  },
  returns: v.object({
    membershipId: v.id("organizationMembers"),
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
      throw new Error("Enter a valid email address.");
    }
    const target = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();
    if (target === null) {
      // Clients that want pending-invite behaviour catch the
      // ERR_NO_ACCOUNT: prefix (see `noAccountError`) and fall
      // back to `organizationInvitations.invite`.
      throw noAccountError();
    }
    const existing = await getOrgMembership(ctx, organizationId, target._id);
    if (existing !== null) {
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
          throw new Error("Can't demote the last organization admin.");
        }
      }
      await ctx.db.patch(existing._id, { role });
      return { membershipId: existing._id, updated: true };
    }
    const membershipId = await ctx.db.insert("organizationMembers", {
      organizationId,
      userId: target._id,
      role,
      invitedBy: callerId,
    });
    await incrementOrgMemberCount(ctx, organizationId, 1);
    return { membershipId, updated: false };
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
    if (target === null) throw new Error("Member not found");
    if (target.role === "orgAdmin" && role !== "orgAdmin") {
      const otherAdmins = await countOrgAdmins(ctx, organizationId, userId);
      if (otherAdmins === 0) {
        throw new Error("Can't demote the last organization admin.");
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
    if (target === null) throw new Error("Member not found");
    if (target.role === "orgAdmin") {
      const otherAdmins = await countOrgAdmins(ctx, organizationId, userId);
      if (otherAdmins === 0) {
        throw new Error("Can't remove the last organization admin.");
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
        throw new Error("Name must be 1–80 characters.");
      }
      patch.name = trimmed;
    }
    if (systemPrompt !== undefined) {
      // Review fix #10 + #11: trim before the length check so
      // trailing whitespace can't sneak past the cap, and store
      // the trimmed value (or undefined if it's now empty).
      const trimmed = systemPrompt.trim();
      if (trimmed.length > ORG_SYSTEM_PROMPT_MAX) {
        throw new Error(`System prompt max ${ORG_SYSTEM_PROMPT_MAX} chars.`);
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
          throw new Error("That email domain is already claimed by another organization.");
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
    if (workspace === null) throw new Error("Workspace not found");
    if (workspace.personal) {
      throw new Error("Personal workspaces can't be attached to an org.");
    }
    const membership = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_and_user", (q) =>
        q.eq("workspaceId", workspaceId).eq("userId", userId),
      )
      .unique();
    if (membership === null || membership.role !== "admin") {
      throw new Error(
        "You must be an admin of the workspace to attach it to an org.",
      );
    }
    if (workspace.organizationId === organizationId) return null;
    if (workspace.organizationId !== undefined) {
      throw new Error(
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
    if (userId === null) throw new Error("Not authenticated");
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null) throw new Error("Workspace not found");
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
      throw new Error("Must be an org admin OR workspace admin to detach.");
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
 */
export const deleteOrganization = mutation({
  args: { organizationId: v.id("organizations") },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    await requireOrgRole(ctx, organizationId, "orgAdmin");
    const org = await ctx.db.get(organizationId);
    if (org === null) return null;
    // Detach every attached workspace (keeps the workspace + its
    // subscription intact).
    const workspaces = await ctx.db
      .query("workspaces")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(500);
    for (const w of workspaces) {
      await ctx.db.patch(w._id, { organizationId: undefined });
    }
    // Sweep memberships.
    const members = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(500);
    for (const m of members) await ctx.db.delete(m._id);
    // Sweep any pending invitations so they don't linger in
    // invitees' inboxes pointing at a dead org (Phase 9.3.4).
    const invites = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(500);
    for (const inv of invites) await ctx.db.delete(inv._id);
    await ctx.db.delete(organizationId);
    return null;
  },
});

// ─── Helpers (private) ─────────────────────────────────────────────

function normalizeSlug(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return undefined;
  if (!SLUG_RX.test(trimmed)) {
    throw new Error(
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
    throw new Error(
      "Email domain must be a bare host with valid labels, e.g. harvard.edu",
    );
  }
  return trimmed;
}

async function incrementOrgMemberCount(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  delta: number,
): Promise<void> {
  const org = await ctx.db.get(organizationId);
  if (org === null) return;
  const next = Math.max(0, (org.memberCount ?? 0) + delta);
  await ctx.db.patch(organizationId, { memberCount: next });
}

async function incrementOrgWorkspaceCount(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  delta: number,
): Promise<void> {
  const org = await ctx.db.get(organizationId);
  if (org === null) return;
  const next = Math.max(0, (org.workspaceCount ?? 0) + delta);
  await ctx.db.patch(organizationId, { workspaceCount: next });
}
