import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { getMembership, requireWorkspaceRole } from "./workspaces";

/**
 * Workspace invitations. Admins invite people by email; the
 * invitee sees pending rows in the header banner + a dedicated
 * `/dashboard/invitations` page and chooses to accept or decline.
 *
 * Accept flow atomically:
 *   1. Verifies the invitation exists, hasn't expired, and matches
 *      the caller's account email.
 *   2. Ensures the invitee isn't already a member.
 *   3. Inserts a `workspaceMembers` row with the invited role.
 *   4. Deletes the invitation row.
 *
 * The `by_workspace_and_email` unique constraint (enforced in
 * `invite`) means re-inviting the same email upgrades the existing
 * pending row instead of stacking duplicates.
 */

const roleLiteral = v.union(
  v.literal("viewer"),
  v.literal("editor"),
  v.literal("admin"),
);

const invitationShape = v.object({
  _id: v.id("workspaceInvitations"),
  _creationTime: v.number(),
  workspaceId: v.id("workspaces"),
  workspaceName: v.union(v.string(), v.null()),
  email: v.string(),
  role: roleLiteral,
  invitedBy: v.id("users"),
  invitedByName: v.union(v.string(), v.null()),
  expiresAt: v.number(),
});

const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// ─── Admin: send an invitation ────────────────────────────────────

export const invite = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    email: v.string(),
    role: roleLiteral,
  },
  returns: v.id("workspaceInvitations"),
  handler: async (ctx, { workspaceId, email, role }) => {
    const { userId } = await requireWorkspaceRole(ctx, workspaceId, "admin");
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      throw new Error("Enter a valid email address.");
    }
    // If the target is already a member, refuse — the admin can
    // change their role via `setMemberRole` instead.
    const existingUser = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalizedEmail))
      .first();
    if (existingUser !== null) {
      const membership = await getMembership(
        ctx,
        workspaceId,
        existingUser._id,
      );
      if (membership !== null) {
        throw new Error("That email is already a workspace member.");
      }
    }
    // Upsert on (workspaceId, email) — re-inviting bumps role +
    // expiry rather than stacking duplicate rows.
    const prior = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_workspace_and_email", (q) =>
        q.eq("workspaceId", workspaceId).eq("email", normalizedEmail),
      )
      .unique();
    const now = Date.now();
    if (prior !== null) {
      await ctx.db.patch(prior._id, {
        role,
        invitedBy: userId,
        createdAt: now,
        expiresAt: now + DEFAULT_TTL_MS,
      });
      return prior._id;
    }
    return await ctx.db.insert("workspaceInvitations", {
      workspaceId,
      email: normalizedEmail,
      role,
      invitedBy: userId,
      createdAt: now,
      expiresAt: now + DEFAULT_TTL_MS,
    });
  },
});

// ─── Admin: revoke a pending invitation ───────────────────────────

export const revoke = mutation({
  args: { invitationId: v.id("workspaceInvitations") },
  returns: v.null(),
  handler: async (ctx, { invitationId }) => {
    const inv = await ctx.db.get(invitationId);
    if (inv === null) return null;
    await requireWorkspaceRole(ctx, inv.workspaceId, "admin");
    await ctx.db.delete(invitationId);
    return null;
  },
});

// ─── Invitee: list my pending invitations ─────────────────────────

export const listMine = query({
  args: {},
  returns: v.array(invitationShape),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const me = await ctx.db.get(userId);
    if (me === null || !me.email) return [];
    const email = me.email.toLowerCase();
    const rows = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_email", (q) => q.eq("email", email))
      .take(50);
    const now = Date.now();
    const live = rows.filter((r) => r.expiresAt > now);
    return await Promise.all(live.map((r) => hydrate(ctx, r)));
  },
});

// ─── Admin: list pending for a workspace ──────────────────────────

export const listForWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(invitationShape),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceRole(ctx, workspaceId, "admin");
    const rows = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(200);
    const now = Date.now();
    const live = rows.filter((r) => r.expiresAt > now);
    return await Promise.all(live.map((r) => hydrate(ctx, r)));
  },
});

// ─── Invitee: accept ──────────────────────────────────────────────

export const accept = mutation({
  args: { invitationId: v.id("workspaceInvitations") },
  returns: v.id("workspaces"),
  handler: async (ctx, { invitationId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const inv = await ctx.db.get(invitationId);
    if (inv === null) throw new Error("Invitation not found");
    if (inv.expiresAt <= Date.now()) {
      throw new Error("This invitation has expired.");
    }
    const me = await ctx.db.get(userId);
    if (me === null || !me.email) throw new Error("Missing user record");
    if (me.email.toLowerCase() !== inv.email) {
      throw new Error("Invitation was sent to a different email address.");
    }
    // Idempotent: if the user is somehow already a member, drop the
    // invitation without inserting a duplicate.
    const existing = await getMembership(ctx, inv.workspaceId, userId);
    if (existing === null) {
      await ctx.db.insert("workspaceMembers", {
        workspaceId: inv.workspaceId,
        userId,
        role: inv.role,
        invitedBy: inv.invitedBy,
      });
    }
    await ctx.db.delete(invitationId);
    return inv.workspaceId;
  },
});

// ─── Invitee: decline ─────────────────────────────────────────────

export const decline = mutation({
  args: { invitationId: v.id("workspaceInvitations") },
  returns: v.null(),
  handler: async (ctx, { invitationId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const inv = await ctx.db.get(invitationId);
    if (inv === null) return null;
    const me = await ctx.db.get(userId);
    if (me === null || !me.email) throw new Error("Missing user record");
    if (me.email.toLowerCase() !== inv.email) {
      // Silent no-op — declining someone else's invite shouldn't leak
      // its existence.
      return null;
    }
    await ctx.db.delete(invitationId);
    return null;
  },
});

// ─── Helpers ──────────────────────────────────────────────────────

async function hydrate(
  ctx: MutationCtx | import("./_generated/server").QueryCtx,
  row: Doc<"workspaceInvitations">,
) {
  const workspace = await ctx.db.get(row.workspaceId);
  const inviter = await ctx.db.get(row.invitedBy);
  return {
    _id: row._id,
    _creationTime: row._creationTime,
    workspaceId: row.workspaceId,
    workspaceName: workspace?.name ?? null,
    email: row.email,
    role: row.role,
    invitedBy: row.invitedBy,
    invitedByName: inviter?.name ?? inviter?.email ?? null,
    expiresAt: row.expiresAt,
  };
}

// Suppress unused-Id-import lint; kept for consumers that read the
// public type.
void ({} as Id<"users">);
