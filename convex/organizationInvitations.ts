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
 * primitive). Under OCC, two concurrent invites for the same pair
 * conflict on the read-set and the loser retries.
 *
 * All queries accept a `now: number` arg per Convex guideline §11 —
 * queries can't read the wall clock without killing cache reuse.
 *
 * Orgs have no seat cap (yet) — memberCount is denormalized for
 * display only, not enforcement. If a seat model lands later,
 * accept + invite should both call an assertSeatAvailable helper
 * (mirroring workspaceBilling.assertSeatAvailable).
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
    const { userId } = await requireOrgRole(
      ctx,
      organizationId,
      "orgAdmin",
    );
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      throw new Error("Enter a valid email address.");
    }
    // Policy on `org.emailDomain` for org-level invites: orgAdmins
    // are trusted to invite anyone (including out-of-domain
    // contractors / adjunct faculty). The stricter domain check
    // sits in `assignments.addStudent` for non-orgAdmin faculty
    // adding students — that's the surface where over-invitation
    // by lower-privileged accounts is a real risk. Review fix #1.
    // If they're already a member, refuse — admin can change role
    // via setMemberRole instead.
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
    // trim + lowercase to match the write-time normalization —
    // some auth providers persist emails with trailing whitespace.
    // Review fix #5.
    const email = me.email.trim().toLowerCase();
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
    // trim + lowercase both sides — matches the write-time
    // normalization in `invite`. Review fix #5.
    if (me.email.trim().toLowerCase() !== inv.email) {
      throw new Error("Invitation was sent to a different email address.");
    }
    // Confirm the org still exists. Throwing rolls back the whole
    // mutation under Convex OCC, so a delete-then-throw pattern
    // wouldn't achieve orphan cleanup — the `sweepExpired` cron
    // is extended below to handle orphaned rows. Review fix #3/#8.
    const org = await ctx.db.get(inv.organizationId);
    if (org === null) {
      throw new Error("That organization no longer exists.");
    }
    // Idempotent: if already a member, just drop the invitation
    // (do NOT re-bump memberCount). Review fix #6.
    const existing = await getOrgMembership(ctx, inv.organizationId, userId);
    if (existing === null) {
      await ctx.db.insert("organizationMembers", {
        organizationId: inv.organizationId,
        userId,
        role: inv.role,
        invitedBy: inv.invitedBy,
      });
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
    if (me.email.trim().toLowerCase() !== inv.email) {
      // Silent no-op — declining someone else's invite shouldn't
      // leak its existence.
      return null;
    }
    await ctx.db.delete(invitationId);
    return null;
  },
});

// ─── Internal: nightly sweep of expired + orphaned invitations ────

export const sweepExpired = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const expired = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(500);
    let deleted = 0;
    for (const r of expired) {
      await ctx.db.delete(r._id);
      deleted++;
    }
    // Also sweep orphans — invitations pointing at organizations
    // that no longer exist. `deleteOrganization` sweeps its own
    // pending invites, but legacy data from before that cascade
    // (or from partial deletions past the .take(500) cap) can
    // still linger. Bounded so a large orphan backlog doesn't
    // trip function limits. Review fix #8.
    if (deleted < 500) {
      const budget = 500 - deleted;
      const recent = await ctx.db
        .query("organizationInvitations")
        .withIndex("by_expiresAt", (q) => q.gte("expiresAt", now))
        .take(budget);
      for (const r of recent) {
        const org = await ctx.db.get(r.organizationId);
        if (org === null) {
          await ctx.db.delete(r._id);
          deleted++;
        }
      }
    }
    return deleted;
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
