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
 * Workspaces + membership + role-based access control.
 *
 * Every authenticated user has a "personal" workspace, auto-created on
 * their first document interaction. Additional workspaces are created
 * explicitly (Phase 3C+ once we ship an invite UI). Access to documents
 * flows through workspaceMembers rows — direct user ownership on the
 * documents table is retained only as a creator/audit field.
 */

export const ROLE_ORDER = ["viewer", "editor", "admin"] as const;
export type Role = (typeof ROLE_ORDER)[number];

export function roleAtLeast(role: Role, minimum: Role): boolean {
  return ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(minimum);
}

const workspaceShape = v.object({
  _id: v.id("workspaces"),
  _creationTime: v.number(),
  name: v.string(),
  ownerUserId: v.id("users"),
  personal: v.boolean(),
  role: v.union(v.literal("viewer"), v.literal("editor"), v.literal("admin")),
});

const memberShape = v.object({
  _id: v.id("workspaceMembers"),
  userId: v.id("users"),
  role: v.union(v.literal("viewer"), v.literal("editor"), v.literal("admin")),
  email: v.union(v.string(), v.null()),
  name: v.union(v.string(), v.null()),
});

/**
 * Return the caller's own membership in a workspace, or null if they
 * don't belong. Used by the RBAC helpers below; also exported so
 * clients can conditionally render admin controls.
 */
export async function getMembership(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
): Promise<Doc<"workspaceMembers"> | null> {
  return await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace_and_user", (q) =>
      q.eq("workspaceId", workspaceId).eq("userId", userId),
    )
    .unique();
}

/**
 * Authorize the caller for a specific workspace + minimum role.
 * Throws if the user isn't signed in, isn't a member, or lacks the
 * required role. Returns the caller's userId + membership row so the
 * caller doesn't need to re-fetch.
 */
export async function requireWorkspaceRole(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
  minimum: Role,
): Promise<{ userId: Id<"users">; membership: Doc<"workspaceMembers"> }> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new Error("Not authenticated");
  const membership = await getMembership(ctx, workspaceId, userId);
  if (membership === null) throw new Error("Not authorized");
  if (!roleAtLeast(membership.role, minimum)) {
    throw new Error(`Requires ${minimum} role`);
  }
  return { userId, membership };
}

/**
 * Ensures the caller has a personal workspace. Called from any code
 * path that needs a workspaceId in-hand (creating a document, opening
 * the docs list on a fresh account, etc.). Idempotent — a repeat call
 * returns the existing personal workspace unchanged.
 *
 * Also backfills any pre-Phase-3 documents that the user owns directly
 * but which don't yet have a workspaceId, so the migration to workspace
 * ACL is invisible to existing users.
 */
export async function ensurePersonalWorkspace(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"workspaces">> {
  const existing = await ctx.db
    .query("workspaces")
    .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
    .filter((q) => q.eq(q.field("personal"), true))
    .first();
  if (existing !== null) {
    await backfillLegacyDocuments(ctx, userId, existing._id);
    return existing;
  }
  const user = await ctx.db.get(userId);
  const displayName = user?.name ?? user?.email ?? "My workspace";
  const workspaceId = await ctx.db.insert("workspaces", {
    name: `${displayName} — Personal`,
    ownerUserId: userId,
    personal: true,
  });
  await ctx.db.insert("workspaceMembers", {
    workspaceId,
    userId,
    role: "admin",
  });
  await backfillLegacyDocuments(ctx, userId, workspaceId);
  const created = await ctx.db.get(workspaceId);
  if (created === null) throw new Error("Failed to create workspace");
  return created;
}

/**
 * Query variant of ensurePersonalWorkspace: returns null if the user
 * doesn't have one yet, since queries can't create rows. Used by the
 * client to know whether to trigger the provisioning mutation.
 */
async function findPersonalWorkspace(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"workspaces"> | null> {
  return await ctx.db
    .query("workspaces")
    .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
    .filter((q) => q.eq(q.field("personal"), true))
    .first();
}

/**
 * Attach any pre-Phase-3 documents owned by this user to their
 * workspace. Cheap because pre-migration docs are bounded by the
 * user's own history, and we only touch ones where workspaceId is
 * still unset.
 */
async function backfillLegacyDocuments(
  ctx: MutationCtx,
  userId: Id<"users">,
  workspaceId: Id<"workspaces">,
): Promise<void> {
  const orphaned = await ctx.db
    .query("documents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .filter((q) => q.eq(q.field("workspaceId"), undefined))
    .collect();
  for (const doc of orphaned) {
    await ctx.db.patch(doc._id, { workspaceId });
  }
}

// ─── Public query: workspaces I belong to ────────────────────────────

export const listMine = query({
  args: {},
  returns: v.array(workspaceShape),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const memberships = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const rows = [];
    for (const m of memberships) {
      const w = await ctx.db.get(m.workspaceId);
      if (w === null) continue;
      rows.push({
        _id: w._id,
        _creationTime: w._creationTime,
        name: w.name,
        ownerUserId: w.ownerUserId,
        personal: w.personal,
        role: m.role,
      });
    }
    // Personal first, then alphabetical by name for stable UI ordering.
    rows.sort((a, b) => {
      if (a.personal !== b.personal) return a.personal ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return rows;
  },
});

// ─── Public query: members of a specific workspace ───────────────────

export const listMembers = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(memberShape),
  handler: async (ctx, { workspaceId }) => {
    // Any member can see the roster; only admins can change it. Cap
    // at 500 so a future large workspace can't blow up the query.
    await requireWorkspaceRole(ctx, workspaceId, "viewer");
    const memberships = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(500);
    const rows = [];
    for (const m of memberships) {
      const user = await ctx.db.get(m.userId);
      rows.push({
        _id: m._id,
        userId: m.userId,
        role: m.role,
        email: user?.email ?? null,
        name: user?.name ?? null,
      });
    }
    return rows;
  },
});

// ─── Public mutation: create-personal (idempotent) ───────────────────

export const ensureMinePersonal = mutation({
  args: {},
  returns: v.id("workspaces"),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const ws = await ensurePersonalWorkspace(ctx, userId);
    return ws._id;
  },
});

// ─── Public mutation: set a member's role (admin only) ───────────────

export const setMemberRole = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    role: v.union(
      v.literal("viewer"),
      v.literal("editor"),
      v.literal("admin"),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, userId, role }) => {
    const { userId: callerId } = await requireWorkspaceRole(
      ctx,
      workspaceId,
      "admin",
    );
    // Guardrail: you can't demote yourself out of the last admin seat.
    // We enforce it by counting other admins; if there are none and
    // you're stepping down, refuse.
    if (userId === callerId && role !== "admin") {
      // Only need existence, not the full list — use .first() so we
      // don't scan every member of a large workspace to prove one
      // other admin exists.
      const otherAdmin = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .filter((q) =>
          q.and(
            q.eq(q.field("role"), "admin"),
            q.neq(q.field("userId"), callerId),
          ),
        )
        .first();
      if (otherAdmin === null) {
        throw new Error("Cannot remove the last admin from the workspace");
      }
    }
    const target = await getMembership(ctx, workspaceId, userId);
    if (target === null) throw new Error("Member not found");
    await ctx.db.patch(target._id, { role });
    return null;
  },
});

// ─── Internal helper for tests ───────────────────────────────────────

export { findPersonalWorkspace };
