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
 * Admin surface for plans, subscriptions, and per-user usage.
 *
 * Access is gated by ADMIN_EMAILS on the Convex deployment: comma-separated
 * list of email addresses. A signed-in user whose `users.email` matches
 * one of them is considered an admin. Until proper RBAC lands this is the
 * pragmatic gate that keeps random signed-in users out.
 *
 *   npx convex env set ADMIN_EMAILS "you@example.com,teammate@example.com"
 */

const planShape = v.object({
  _id: v.id("plans"),
  _creationTime: v.number(),
  key: v.string(),
  displayName: v.string(),
  monthlyQuotaSmall: v.number(),
  monthlyQuotaLarge: v.number(),
  maxInputChars: v.number(),
  smallThresholdChars: v.number(),
  smallModel: v.string(),
  largeModel: v.string(),
  allowedIntents: v.array(v.string()),
});

async function requireAdmin(
  ctx: QueryCtx | MutationCtx,
): Promise<Doc<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new Error("Not authenticated");
  const user = await ctx.db.get(userId);
  if (user === null) throw new Error("User not found");
  const allowedRaw = process.env.ADMIN_EMAILS ?? "";
  const allowed = allowedRaw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const email = (user.email ?? "").toLowerCase();
  if (!email || !allowed.includes(email)) {
    throw new Error(
      "Not authorized. Ask an admin to add your email to ADMIN_EMAILS.",
    );
  }
  return user;
}

/**
 * Public "am I admin?" check so the /admin page can render a friendly
 * "not authorized" state instead of a 500.
 */
export const isCurrentUserAdmin = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return false;
    const user = await ctx.db.get(userId);
    if (user === null || !user.email) return false;
    const allowedRaw = process.env.ADMIN_EMAILS ?? "";
    const allowed = allowedRaw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return allowed.includes(user.email.toLowerCase());
  },
});

export const listPlans = query({
  args: {},
  returns: v.array(planShape),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.db.query("plans").collect();
  },
});

export const updatePlan = mutation({
  args: {
    planId: v.id("plans"),
    patch: v.object({
      displayName: v.optional(v.string()),
      monthlyQuotaSmall: v.optional(v.number()),
      monthlyQuotaLarge: v.optional(v.number()),
      maxInputChars: v.optional(v.number()),
      smallThresholdChars: v.optional(v.number()),
      smallModel: v.optional(v.string()),
      largeModel: v.optional(v.string()),
      allowedIntents: v.optional(v.array(v.string())),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { planId, patch }) => {
    await requireAdmin(ctx);
    // Basic sanity checks: no negative numbers.
    for (const [key, value] of Object.entries(patch)) {
      if (typeof value === "number" && value < 0) {
        throw new Error(`${key} must be >= 0`);
      }
    }
    await ctx.db.patch(planId, patch);
    return null;
  },
});

const userSummary = v.object({
  _id: v.id("users"),
  name: v.union(v.string(), v.null()),
  email: v.union(v.string(), v.null()),
  planKey: v.string(),
  smallCountThisMonth: v.number(),
  largeCountThisMonth: v.number(),
});

function currentMonthKey(): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export const listUsers = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(userSummary),
  handler: async (ctx, { limit }) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(limit ?? 100);
    const month = currentMonthKey();
    const summaries = await Promise.all(
      users.map(async (u) => {
        const sub = await ctx.db
          .query("userSubscriptions")
          .withIndex("by_user", (q) => q.eq("userId", u._id))
          .unique();
        const usage = await ctx.db
          .query("usage")
          .withIndex("by_user_and_month", (q) =>
            q.eq("userId", u._id).eq("monthYear", month),
          )
          .unique();
        return {
          _id: u._id,
          name: u.name ?? null,
          email: u.email ?? null,
          planKey: sub?.planKey ?? "free",
          smallCountThisMonth: usage?.smallCount ?? 0,
          largeCountThisMonth: usage?.largeCount ?? 0,
        };
      }),
    );
    return summaries;
  },
});

export const setUserPlan = mutation({
  args: { userId: v.id("users"), planKey: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, planKey }) => {
    await requireAdmin(ctx);
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", planKey))
      .unique();
    if (plan === null) throw new Error(`No plan with key "${planKey}"`);

    const existing = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (existing === null) {
      await ctx.db.insert("userSubscriptions", {
        userId,
        planKey,
        since: Date.now(),
      });
    } else {
      await ctx.db.patch(existing._id, { planKey, since: Date.now() });
    }
    return null;
  },
});

export const resetUserMonthlyUsage = mutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await requireAdmin(ctx);
    const month = currentMonthKey();
    const row = await ctx.db
      .query("usage")
      .withIndex("by_user_and_month", (q) =>
        q.eq("userId", userId).eq("monthYear", month),
      )
      .unique();
    if (row !== null) {
      await ctx.db.patch(row._id, { smallCount: 0, largeCount: 0 });
    }
    return null;
  },
});

const dashboardStats = v.object({
  totalUsers: v.number(),
  totalPlans: v.number(),
  aiRequestsToday: v.number(),
  aiErrorsToday: v.number(),
});

export const getDashboardStats = query({
  args: {},
  returns: dashboardStats,
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(10_000);
    const plans = await ctx.db.query("plans").collect();
    const dayStart = (() => {
      const d = new Date();
      d.setUTCHours(0, 0, 0, 0);
      return d.getTime();
    })();
    const recent = await ctx.db
      .query("aiRequests")
      .withIndex("by_creation_time", (q) => q.gte("_creationTime", dayStart))
      .take(10_000);
    const errors = recent.filter((r) => r.status === "error").length;
    return {
      totalUsers: users.length,
      totalPlans: plans.length,
      aiRequestsToday: recent.length,
      aiErrorsToday: errors,
    };
  },
});

/**
 * Recent AI errors surfaced to admins so upstream provider failures
 * (OpenRouter 402, rate limits, timeouts, etc.) are visible without
 * digging into the Convex logs. Ordered newest-first.
 */
export const recentAiErrors = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      _id: v.id("aiRequests"),
      _creationTime: v.number(),
      feature: v.string(),
      model: v.string(),
      tier: v.optional(v.union(v.literal("small"), v.literal("large"))),
      errorMessage: v.optional(v.string()),
      userEmail: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { limit }) => {
    await requireAdmin(ctx);
    const cap = Math.min(Math.max(limit ?? 50, 1), 200);
    // Scan the most recent aiRequests and filter for errors. Index is
    // by_creation_time so newest come first.
    const rows = await ctx.db
      .query("aiRequests")
      .order("desc")
      .take(cap * 4);
    const errors = rows.filter((r) => r.status === "error").slice(0, cap);
    const results = [];
    for (const r of errors) {
      const user = await ctx.db.get(r.userId);
      results.push({
        _id: r._id,
        _creationTime: r._creationTime,
        feature: r.feature,
        model: r.model,
        tier: r.tier,
        errorMessage: r.errorMessage,
        userEmail: user?.email ?? null,
      });
    }
    return results;
  },
});
