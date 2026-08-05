import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type QueryCtx,
} from "./_generated/server";
import { getOrgMembership, requireOrgRole } from "./organizations";

/**
 * Pending organization invitations — Phase 9.3.4. Mirrors the
 * workspace-invitations flow from Phase 9.1: an orgAdmin invites
 * someone who doesn't have a SomVerba account yet; the row is held
 * until they sign up, then the invitee accepts from the shared
 * `/dashboard/invitations` page.
 *
 * Uniqueness on (organizationId, email) is enforced by the mutation
 * reading `.unique()` before inserting (Convex has no unique-index
 * primitive). OCC serializes concurrent invites for the same pair.
 *
 * All queries accept a `now: number` arg per Convex guideline §11 —
 * queries can't read the wall clock without killing cache reuse.
 */

const roleLiteral = v.union(
  v.literal("student"),
  v.literal("faculty"),
  v.literal("supervisor"),
  v.literal("orgAdmin"),
);

const invitationShape = v.object({
  _id: v.id("organizationInvitations"),
  _creationTime: v.number(),
  organizationId: v.id("organizations"),
  organizationName: v.union(v.string(), v.null()),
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
    organizationId: v.id("organizations"),
    email: v.string(),
    role: roleLiteral,
  },
  returns: v.id("organizationInvitations"),
  handler: async (ctx, { organizationId, email, role }) => {
    const { userId, membership } = await requireOrgRole(
      ctx,
      organizationId,
      "orgAdmin",
    );
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      throw new Error("Enter a valid email address.");
    }
    // Enforce org.emailDomain the same way `assignments.addStudent`
    // does — non-orgAdmin can't invite out-of-domain (moot here
    // since invite requires orgAdmin, but keeps the future-proof
    // pattern consistent).
    void membership;
    const org = await ctx.db.get(organizationId);
    if (
      org?.emailDomain !== undefined &&
      org.emailDomain.length > 0 &&
      !normalizedEmail.endsWith(`@${org.emailDomain}`)
    ) {
      // orgAdmin CAN invite out-of-domain — but we surface a soft
      // warning via the error code so the client can confirm.
      // Otherwise it's a silent policy violation.
      // NOTE: policy TBD; for now allow all orgAdmin invites.
    }
    // If the target already has an account AND is already a member,
    // refuse — admin can change role via setMemberRole.
    const existingUser = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalizedEmail))
      .first();
    if (existingUser !== null) {
      const memb = await getOrgMembership(ctx, organizationId, existingUser._id);
      if (memb !== null) {
        throw new Error("That email is already an organization member.");
      }
    }
    // Upsert on (organizationId, email).
    const prior = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organization_and_email", (q) =>
        q.eq("organizationId", organizationId).eq("email", normalizedEmail),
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
    return await ctx.db.insert("organizationInvitations", {
      organizationId,
      email: normalizedEmail,
      role,
      invitedBy: userId,
      createdAt: now,
      expiresAt: now + DEFAULT_TTL_MS,
    });
  },
});

// ─── Admin: revoke ────────────────────────────────────────────────

export const revoke = mutation({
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
      .query("organizationInvitations")
      .withIndex("by_email", (q) => q.eq("email", email))
      .take(100);
    const live = rows.filter((r) => r.expiresAt > now);
    const hydrated = await Promise.all(live.map((r) => hydrate(ctx, r)));
    // Drop invitations pointing at deleted orgs.
    return hydrated.filter((r) => r.organizationName !== null);
  },
});

// ─── Admin: list pending for an org ───────────────────────────────

export const listForOrganization = query({
  args: { organizationId: v.id("organizations"), now: v.number() },
  returns: v.array(invitationShape),
  handler: async (ctx, { organizationId, now }) => {
    await requireOrgRole(ctx, organizationId, "orgAdmin");
    const rows = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(500);
    const live = rows.filter((r) => r.expiresAt > now);
    return await Promise.all(live.map((r) => hydrate(ctx, r)));
  },
});

// ─── Invitee: accept ──────────────────────────────────────────────

export const accept = mutation({
  args: { invitationId: v.id("organizationInvitations") },
  returns: v.id("organizations"),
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
    // Confirm the org still exists.
    const org = await ctx.db.get(inv.organizationId);
    if (org === null) {
      await ctx.db.delete(invitationId);
      throw new Error("That organization no longer exists.");
    }
    // Idempotent: if already a member, just drop the invitation.
    const existing = await getOrgMembership(ctx, inv.organizationId, userId);
    if (existing === null) {
      await ctx.db.insert("organizationMembers", {
        organizationId: inv.organizationId,
        userId,
        role: inv.role,
        invitedBy: inv.invitedBy,
      });
      // Bump denormalized memberCount.
      await ctx.db.patch(inv.organizationId, {
        memberCount: (org.memberCount ?? 0) + 1,
      });
    }
    await ctx.db.delete(invitationId);
    return inv.organizationId;
  },
});

// ─── Invitee: decline ─────────────────────────────────────────────

export const decline = mutation({
  args: { invitationId: v.id("organizationInvitations") },
  returns: v.null(),
  handler: async (ctx, { invitationId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const inv = await ctx.db.get(invitationId);
    if (inv === null) return null;
    const me = await ctx.db.get(userId);
    if (me === null || !me.email) throw new Error("Missing user record");
    if (me.email.toLowerCase() !== inv.email) {
      // Silent no-op — declining someone else's invite shouldn't
      // leak its existence.
      return null;
    }
    await ctx.db.delete(invitationId);
    return null;
  },
});

// ─── Internal: nightly sweep of expired invitations ───────────────

export const sweepExpired = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(500);
    for (const r of rows) await ctx.db.delete(r._id);
    return rows.length;
  },
});

// ─── Helpers ──────────────────────────────────────────────────────

async function hydrate(
  ctx: QueryCtx,
  row: Doc<"organizationInvitations">,
) {
  const org = await ctx.db.get(row.organizationId);
  const inviter = await ctx.db.get(row.invitedBy);
  return {
    _id: row._id,
    _creationTime: row._creationTime,
    organizationId: row.organizationId,
    organizationName: org?.name ?? null,
    email: row.email,
    role: row.role,
    invitedBy: row.invitedBy,
    invitedByName: inviter?.name ?? inviter?.email ?? null,
    expiresAt: row.expiresAt,
  };
}
