import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type QueryCtx,
} from "./_generated/server";
import { assertSeatAvailable } from "./workspaceBilling";
import { getMembership, requireWorkspaceRole } from "./workspaces";

/**
 * Workspace invitations. Admins invite people by email; the
 * invitee sees pending rows in the header banner + a dedicated
 * `/dashboard/invitations` page and chooses to accept or decline.
 *
 * Accept flow atomically:
 *   1. Verifies the invitation exists, hasn't expired, and matches
 *      the caller's account email.
 *   2. Confirms the target workspace still exists (deleteWorkspace
 *      also sweeps invitation rows, so this is belt-and-braces).
 *   3. Ensures the invitee isn't already a member.
 *   4. Inserts a `workspaceMembers` row with the invited role.
 *   5. Deletes the invitation row.
 *
 * Uniqueness on (workspaceId, email) is enforced by the `invite`
 * mutation reading `.unique()` before inserting; two concurrent
 * calls OCC-conflict and the loser takes the patch branch.
 *
 * All queries accept a `now: number` arg from the client instead of
 * reading `Date.now()` server-side. Convex guideline §11 forbids
 * wall-clock reads in queries (kills cache reuse; results otherwise
 * only refresh when a client explicitly re-subscribes).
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
  args: { now: v.number() },
  returns: v.array(invitationShape),
  handler: async (ctx, { now }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const me = await ctx.db.get(userId);
    if (me === null || !me.email) return [];
    const email = me.email.toLowerCase();
    const rows = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_email", (q) => q.eq("email", email))
      .take(100);
    const live = rows.filter((r) => r.expiresAt > now);
    // Drop invites whose workspace was deleted out from under the
    // row (should be rare — deleteWorkspace sweeps invitations —
    // but keeps stale rows from tempting the invitee into an
    // orphan-membership insert).
    const hydrated = await Promise.all(live.map((r) => hydrate(ctx, r)));
    return hydrated.filter((r) => r.workspaceName !== null);
  },
});

// ─── Admin: list pending for a workspace ──────────────────────────

export const listForWorkspace = query({
  args: { workspaceId: v.id("workspaces"), now: v.number() },
  returns: v.array(invitationShape),
  handler: async (ctx, { workspaceId, now }) => {
    await requireWorkspaceRole(ctx, workspaceId, "admin");
    const rows = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(200);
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
    // Confirm the workspace still exists. `deleteWorkspace` sweeps
    // invitations, but a race between "admin delete" and "invitee
    // accept" would otherwise create an orphan membership row.
    const workspace = await ctx.db.get(inv.workspaceId);
    if (workspace === null) {
      await ctx.db.delete(invitationId);
      throw new Error("That workspace no longer exists.");
    }
    // Idempotent: if the user is somehow already a member, drop the
    // invitation without inserting a duplicate.
    const existing = await getMembership(ctx, inv.workspaceId, userId);
    if (existing === null) {
      // Phase 9.2: refuse to insert past the workspace's plan seat
      // cap. The invitation row stays so an admin can free a seat
      // and the invitee can retry.
      await assertSeatAvailable(ctx, inv.workspaceId);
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

// ─── Internal: nightly sweep of expired invitations ───────────────

/**
 * Deletes invitation rows whose `expiresAt` is in the past. Runs
 * from `convex/crons.ts` daily. Bounded per-call so a runaway
 * backlog can't trip function limits — the cron will chew through
 * the rest tomorrow.
 */
export const sweepExpired = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(500);
    for (const r of rows) await ctx.db.delete(r._id);
    return rows.length;
  },
});

// ─── Internal: cascade-delete when a workspace is torn down ───────

/** Called from `workspaces.deleteWorkspace` to keep listMine /
 *  listForWorkspace from serving invites into a dead workspace. */
export const deleteForWorkspace = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.number(),
  handler: async (ctx, { workspaceId }) => {
    const rows = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(500);
    for (const r of rows) await ctx.db.delete(r._id);
    return rows.length;
  },
});

// ─── Helpers ──────────────────────────────────────────────────────

async function hydrate(ctx: QueryCtx, row: Doc<"workspaceInvitations">) {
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
