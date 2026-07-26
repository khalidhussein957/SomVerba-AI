import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "./_generated/server";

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
 * Public check for whether a phone number is available before signup.
 * Returns `false` if any user already has that phone stored.
 *
 * There is a small TOCTOU window between this check and the actual insert
 * during signup. For a new/small product that is acceptable; a stricter
 * guarantee would require a component-level uniqueness helper.
 */
export const isPhoneAvailable = query({
  args: { phone: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { phone }) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("phone", (q) => q.eq("phone", phone))
      .unique();
    return existing === null;
  },
});

/**
 * Current user's plan + this month's AI usage counters + limits.
 * Powers the usage card on /dashboard.
 */
export const myUsage = query({
  args: {},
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
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;

    const sub = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const planKey = sub?.planKey ?? "free";
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", planKey))
      .unique();
    if (plan === null) return null;

    const d = new Date();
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
    };
  },
});
