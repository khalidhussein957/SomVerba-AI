import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";

/**
 * Institutional organizations — Phase 9.3.1 foundation for
 * university / school / classroom tenants. An org sits above
 * `workspaces` and holds many of them; roles live in
 * `organizationMembers` and grant access to EVERY child workspace
 * without needing a per-workspace membership row.
 *
 * Role hierarchy (weakest → strongest):
 *   student     → owns one or more workspaces inside the org
 *   faculty     → creates + manages workspaces; reads assignment
 *                 workspaces they own
 *   supervisor  → read-only across all workspaces in the org
 *   orgAdmin    → full control: members, settings, deletion
 *
 * `resolveEffectiveWorkspaceRole` is the composition point that
 * later phases (documents, comments, files) will hit — an
 * org-level role can grant workspace access even without an
 * explicit `workspaceMembers` row.
 */

export const ORG_ROLE_ORDER = [
  "student",
  "faculty",
  "supervisor",
  "orgAdmin",
] as const;
export type OrgRole = (typeof ORG_ROLE_ORDER)[number];

const orgRoleLiteral = v.union(
  v.literal("student"),
  v.literal("faculty"),
  v.literal("supervisor"),
  v.literal("orgAdmin"),
);

const ORG_SYSTEM_PROMPT_MAX = 2000;
const SLUG_RX = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/;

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

/** Returns the caller's membership in an org, or null. */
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
  return ORG_ROLE_ORDER.indexOf(role) >= ORG_ROLE_ORDER.indexOf(minimum);
}

/**
 * Authorize the caller against an org with a minimum role. Throws
 * on unauth / non-member / insufficient-role.
 */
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
    const rows = await Promise.all(
      memberships.map(async (m) => {
        const org = await ctx.db.get(m.organizationId);
        if (org === null) return null;
        return { org, role: m.role };
      }),
    );
    const live = rows.filter(
      (r): r is { org: Doc<"organizations">; role: OrgRole } => r !== null,
    );
    // Hydrate each with member + workspace counts for the dashboard
    // list. Both bounded per org.
    return await Promise.all(
      live.map(async ({ org, role }) => {
        const members = await ctx.db
          .query("organizationMembers")
          .withIndex("by_organization", (q) =>
            q.eq("organizationId", org._id),
          )
          .take(500);
        const workspaces = await ctx.db
          .query("workspaces")
          .withIndex("by_organization", (q) =>
            q.eq("organizationId", org._id),
          )
          .take(500);
        return {
          _id: org._id,
          _creationTime: org._creationTime,
          name: org.name,
          slug: org.slug,
          emailDomain: org.emailDomain,
          systemPrompt: org.systemPrompt,
          createdBy: org.createdBy,
          role,
          memberCount: members.length,
          workspaceCount: workspaces.length,
        };
      }),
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
      email: v.union(v.string(), v.null()),
      name: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { organizationId }) => {
    await requireOrgRole(ctx, organizationId, "student");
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
          email: user?.email ?? null,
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
    // Faculty + supervisor + orgAdmin can browse; students see only
    // their own workspaces via the sidebar switcher.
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
    const normSlug = slug?.trim().toLowerCase();
    if (normSlug !== undefined && normSlug.length > 0) {
      if (!SLUG_RX.test(normSlug)) {
        throw new Error(
          "Slug must be 3–40 lowercase letters/numbers/dashes and can't start or end with a dash.",
        );
      }
      const existing = await ctx.db
        .query("organizations")
        .withIndex("by_slug", (q) => q.eq("slug", normSlug))
        .unique();
      if (existing !== null) throw new Error("That slug is already taken.");
    }
    const normDomain = emailDomain?.trim().toLowerCase();
    if (normDomain !== undefined && normDomain.length > 0) {
      // Bare host — accept "harvard.edu" but not "@harvard.edu" or
      // "https://harvard.edu". Prevents an admin from typo-claiming
      // an unclaimed variant.
      if (!/^[a-z0-9][a-z0-9.-]{1,253}\.[a-z]{2,}$/.test(normDomain)) {
        throw new Error("Email domain must be a bare host, e.g. harvard.edu");
      }
    }
    const orgId = await ctx.db.insert("organizations", {
      name: trimmedName,
      slug: normSlug && normSlug.length > 0 ? normSlug : undefined,
      emailDomain: normDomain && normDomain.length > 0 ? normDomain : undefined,
      createdBy: userId,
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
    // Locate the user (must exist — no pending-invite flow at 9.3.1;
    // that piece can lift from workspaceInvitations later).
    const target = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();
    if (target === null) {
      throw new Error(
        "ERR_NO_ACCOUNT: No account with that email. They need to sign up first.",
      );
    }
    const existing = await getOrgMembership(ctx, organizationId, target._id);
    if (existing !== null) {
      await ctx.db.patch(existing._id, { role });
      return { membershipId: existing._id, updated: true };
    }
    const membershipId = await ctx.db.insert("organizationMembers", {
      organizationId,
      userId: target._id,
      role,
      invitedBy: callerId,
    });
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
    // Last-admin guard — refuse to demote the only orgAdmin. Same
    // pattern as workspaceMembers.setMemberRole.
    if (target.role === "orgAdmin" && role !== "orgAdmin") {
      const otherAdmin = await ctx.db
        .query("organizationMembers")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", organizationId),
        )
        .filter((q) =>
          q.and(
            q.eq(q.field("role"), "orgAdmin"),
            q.neq(q.field("userId"), userId),
          ),
        )
        .first();
      if (otherAdmin === null) {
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
    // Same last-admin guard as setMemberRole.
    if (target.role === "orgAdmin") {
      const otherAdmin = await ctx.db
        .query("organizationMembers")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", organizationId),
        )
        .filter((q) =>
          q.and(
            q.eq(q.field("role"), "orgAdmin"),
            q.neq(q.field("userId"), userId),
          ),
        )
        .first();
      if (otherAdmin === null) {
        throw new Error("Can't remove the last organization admin.");
      }
    }
    await ctx.db.delete(target._id);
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
      if (systemPrompt.length > ORG_SYSTEM_PROMPT_MAX) {
        throw new Error(`System prompt max ${ORG_SYSTEM_PROMPT_MAX} chars.`);
      }
      patch.systemPrompt =
        systemPrompt.trim().length === 0 ? undefined : systemPrompt;
    }
    if (emailDomain !== undefined) {
      const norm = emailDomain.trim().toLowerCase();
      if (norm.length === 0) {
        patch.emailDomain = undefined;
      } else {
        if (!/^[a-z0-9][a-z0-9.-]{1,253}\.[a-z]{2,}$/.test(norm)) {
          throw new Error("Email domain must be a bare host.");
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
 * Link an existing workspace to this org. Both the caller's
 * workspace-admin AND org-admin roles are required so a workspace
 * admin can't unilaterally hand off their workspace to an org they
 * don't run, and vice versa.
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
    if (
      workspace.organizationId !== undefined &&
      workspace.organizationId !== organizationId
    ) {
      throw new Error(
        "Workspace already belongs to another organization — detach first.",
      );
    }
    await ctx.db.patch(workspaceId, { organizationId });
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
    // Requires org-admin OR workspace-admin.
    const orgMembership = await getOrgMembership(
      ctx,
      workspace.organizationId,
      userId,
    );
    const wsMembership = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace_and_user", (q) =>
        q.eq("workspaceId", workspaceId).eq("userId", userId),
      )
      .unique();
    const isOrgAdmin = orgMembership?.role === "orgAdmin";
    const isWorkspaceAdmin = wsMembership?.role === "admin";
    if (!isOrgAdmin && !isWorkspaceAdmin) {
      throw new Error(
        "Must be an org admin OR workspace admin to detach.",
      );
    }
    await ctx.db.patch(workspaceId, { organizationId: undefined });
    return null;
  },
});
