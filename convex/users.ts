import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { effectivePlanKey } from "./billing/resourceQuota";

export const currentUser = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (user === null) return null;
    return {
      _id: user._id,
      name: user.name ?? null,
      email: user.email ?? null,
      image: user.image ?? null,
      phone: user.phone ?? null,
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("users"),
      name: v.union(v.string(), v.null()),
      email: v.union(v.string(), v.null()),
      image: v.union(v.string(), v.null()),
      phone: v.union(v.string(), v.null()),
    }),
  ),
});

/**
 * Current user's plan + this month's AI usage counters + limits.
 * Powers the usage card on /dashboard.
 */
export const myUsage = query({
  // Client-supplied clock: queries can't read Date.now() (stale month
  // key + no cache reuse).
  args: { now: v.number() },
  returns: v.union(
    v.null(),
    v.object({
      planKey: v.string(),
      planName: v.string(),
      smallCount: v.number(),
      smallQuota: v.number(),
      largeCount: v.number(),
      largeQuota: v.number(),
      maxInputChars: v.number(),
      monthYear: v.string(),
      allowedIntents: v.array(v.string()),
    }),
  ),
  handler: async (ctx, { now }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;

    const sub = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    // Unpaid (past_due / incomplete) subs fall back to free quotas.
    const planKey = effectivePlanKey(sub);
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", planKey))
      .unique();
    if (plan === null) return null;

    const d = new Date(now);
    const monthYear = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const usage = await ctx.db
      .query("usage")
      .withIndex("by_user_and_month", (q) =>
        q.eq("userId", userId).eq("monthYear", monthYear),
      )
      .unique();

    return {
      planKey: plan.key,
      planName: plan.displayName,
      smallCount: usage?.smallCount ?? 0,
      smallQuota: plan.monthlyQuotaSmall,
      largeCount: usage?.largeCount ?? 0,
      largeQuota: plan.monthlyQuotaLarge,
      maxInputChars: plan.maxInputChars,
      monthYear,
      allowedIntents: plan.allowedIntents,
    };
  },
});

const PROFILE_COUNT_CAP = 1000;

/**
 * Profile page payload — everything /dashboard/profile needs in a
 * single query so the page renders in one round-trip. Returns null
 * when unauthenticated.
 */
export const myProfile = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("users"),
      _creationTime: v.number(),
      name: v.union(v.string(), v.null()),
      email: v.union(v.string(), v.null()),
      phone: v.union(v.string(), v.null()),
      image: v.union(v.string(), v.null()),
      planKey: v.string(),
      planName: v.string(),
      subscriptionStatus: v.optional(v.string()),
      subscriptionInterval: v.optional(v.string()),
      currentPeriodEnd: v.optional(v.number()),
      cancelAtPeriodEnd: v.optional(v.boolean()),
      documentCount: v.number(),
      workspaceCount: v.number(),
      totalAiRequests: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (user === null) return null;

    const sub = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    // Unpaid (past_due / incomplete) subs fall back to free quotas.
    const planKey = effectivePlanKey(sub);
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", planKey))
      .unique();

    // Bounded counts: the profile shows "1000+" style caps rather
    // than reading a heavy user's whole history on every render.
    const documents = await ctx.db
      .query("documents")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(PROFILE_COUNT_CAP);
    const workspaces = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(PROFILE_COUNT_CAP);
    const aiRequests = await ctx.db
      .query("aiRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(PROFILE_COUNT_CAP);

    return {
      _id: user._id,
      _creationTime: user._creationTime,
      name: user.name ?? null,
      email: user.email ?? null,
      phone: user.phone ?? null,
      image: user.image ?? null,
      planKey,
      planName: plan?.displayName ?? planKey,
      subscriptionStatus: sub?.status,
      subscriptionInterval: sub?.interval,
      currentPeriodEnd: sub?.currentPeriodEnd,
      cancelAtPeriodEnd: sub?.cancelAtPeriodEnd,
      documentCount: documents.length,
      workspaceCount: workspaces.length,
      totalAiRequests: aiRequests.length,
    };
  },
});

/**
 * Update the caller's name / phone. Email stays managed by the auth
 * provider and can't be edited here.
 */
export const updateProfile = mutation({
  args: {
    name: v.optional(v.union(v.string(), v.null())),
    phone: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, { name, phone }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");

    const patch: Record<string, unknown> = {};

    if (name !== undefined) {
      if (name === null || name.trim().length === 0) {
        patch.name = undefined;
      } else {
        const trimmed = name.trim();
        if (trimmed.length > 80) {
          throw new ConvexError("Name must be 80 characters or fewer.");
        }
        patch.name = trimmed;
      }
    }

    if (phone !== undefined) {
      if (phone === null || phone.trim().length === 0) {
        patch.phone = undefined;
      } else {
        const trimmed = phone.trim();
        // Basic E.164 sanity check — full validation happened at signup;
        // this is a re-edit surface so keep the guard lightweight.
        if (!/^\+?[0-9\s\-()]{6,20}$/.test(trimmed)) {
          throw new ConvexError("Phone must be a valid international number.");
        }
        // Uniqueness check: bail if someone else already owns this
        // phone. take(2), not unique(): a legacy duplicate must not
        // crash the profile editor.
        const holders = await ctx.db
          .query("users")
          .withIndex("phone", (q) => q.eq("phone", trimmed))
          .take(2);
        if (holders.some((u) => u._id !== userId)) {
          throw new ConvexError("This phone number is already in use.");
        }
        patch.phone = trimmed;
      }
    }

    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(userId, patch);
    }
    return null;
  },
});
