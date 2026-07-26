import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { rateLimiter } from "../rateLimiter";

/**
 * Default-runtime quota gate. Called from `ai/rewrite:run` (Node action)
 * via `ctx.runMutation`. Every call either returns the model to use or
 * throws a friendly error the extension surfaces in its red card.
 *
 * Responsibilities:
 *   - Enforce burst rate limit (via @convex-dev/rate-limiter)
 *   - Resolve the user's plan (defaults to "free" if no subscription)
 *   - Reject text longer than the plan's max
 *   - Reject intents the plan doesn't allow
 *   - Route to small vs large model by text length threshold
 *   - Increment the correct monthly usage counter (small vs large)
 *   - Throw when the plan's monthly quota is exhausted
 */

const intentLiteral = v.union(
  v.literal("improve"),
  v.literal("rewrite"),
  v.literal("fix"),
  v.literal("shorten"),
  v.literal("expand"),
  v.literal("tone"),
  v.literal("ask"),
);

const FREE_PLAN_KEY = "free";

function monthKey(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

async function loadPlan(
  ctx: { db: { query: (t: "plans") => any } },
  key: string,
): Promise<Doc<"plans"> | null> {
  return await ctx.db
    .query("plans")
    .withIndex("by_key", (q: any) => q.eq("key", key))
    .unique();
}

async function loadUserPlanKey(
  ctx: { db: { query: (t: "userSubscriptions") => any } },
  userId: Id<"users">,
): Promise<string> {
  const row = await ctx.db
    .query("userSubscriptions")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .unique();
  return row?.planKey ?? FREE_PLAN_KEY;
}

export const checkAndConsume = internalMutation({
  args: {
    userId: v.id("users"),
    textLength: v.number(),
    intent: intentLiteral,
  },
  returns: v.object({
    model: v.string(),
    tier: v.union(v.literal("small"), v.literal("large")),
    planKey: v.string(),
  }),
  handler: async (ctx, { userId, textLength, intent }) => {
    // Burst gate. Cheap sanity check against abuse loops.
    await rateLimiter.limit(ctx, "aiAction", { key: userId, throws: true });

    // Resolve plan (or default to free). If the free plan itself hasn't
    // been seeded yet, fall through with a hard-coded emergency default so
    // the very first user's first call doesn't 500.
    const planKey = await loadUserPlanKey(ctx, userId);
    let plan = await loadPlan(ctx, planKey);
    if (plan === null && planKey !== FREE_PLAN_KEY) {
      // Unknown plan key on the user row — treat as free.
      plan = await loadPlan(ctx, FREE_PLAN_KEY);
    }
    if (plan === null) {
      throw new Error(
        "Plans are not seeded yet. An admin needs to run `plans.seedDefaults` " +
          "or seed the `plans` table from the Convex dashboard.",
      );
    }

    // Length gate.
    if (textLength > plan.maxInputChars) {
      throw new Error(
        `Text is ${textLength} characters. Your ${plan.displayName} plan ` +
          `allows up to ${plan.maxInputChars} per request.`,
      );
    }

    // Feature gate.
    if (!plan.allowedIntents.includes(intent)) {
      throw new Error(
        `The "${intent}" action isn't on your ${plan.displayName} plan.`,
      );
    }

    // Tier selection.
    const tier: "small" | "large" =
      textLength <= plan.smallThresholdChars ? "small" : "large";
    const quota = tier === "small" ? plan.monthlyQuotaSmall : plan.monthlyQuotaLarge;
    if (quota <= 0) {
      throw new Error(
        `The ${plan.displayName} plan doesn't include ${tier === "large" ? "premium" : "standard"} AI actions. Upgrade to use this.`,
      );
    }

    // Monthly usage counter (find-or-create).
    const monthYear = monthKey(new Date());
    const existing = await ctx.db
      .query("usage")
      .withIndex("by_user_and_month", (q) =>
        q.eq("userId", userId).eq("monthYear", monthYear),
      )
      .unique();
    const currentCount =
      tier === "small" ? (existing?.smallCount ?? 0) : (existing?.largeCount ?? 0);
    if (currentCount >= quota) {
      throw new Error(
        `Monthly ${tier === "small" ? "standard" : "premium"} quota reached ` +
          `(${quota} ${tier} actions on ${plan.displayName}). ` +
          `Resets on the 1st of next month.`,
      );
    }

    // Reserve one slot before we call the LLM.
    if (existing === null) {
      await ctx.db.insert("usage", {
        userId,
        monthYear,
        smallCount: tier === "small" ? 1 : 0,
        largeCount: tier === "large" ? 1 : 0,
      });
    } else {
      await ctx.db.patch(existing._id, {
        smallCount:
          existing.smallCount + (tier === "small" ? 1 : 0),
        largeCount:
          existing.largeCount + (tier === "large" ? 1 : 0),
      });
    }

    const model = tier === "small" ? plan.smallModel : plan.largeModel;
    return { model, tier, planKey: plan.key };
  },
});

/**
 * Roll back a reserved counter when the LLM call fails after the
 * increment (e.g. provider error, timeout). Idempotent-ish: won't decrement
 * below 0.
 */
export const refund = internalMutation({
  args: {
    userId: v.id("users"),
    tier: v.union(v.literal("small"), v.literal("large")),
  },
  returns: v.null(),
  handler: async (ctx, { userId, tier }) => {
    const monthYear = monthKey(new Date());
    const row = await ctx.db
      .query("usage")
      .withIndex("by_user_and_month", (q) =>
        q.eq("userId", userId).eq("monthYear", monthYear),
      )
      .unique();
    if (row === null) return null;
    await ctx.db.patch(row._id, {
      smallCount:
        tier === "small" ? Math.max(0, row.smallCount - 1) : row.smallCount,
      largeCount:
        tier === "large" ? Math.max(0, row.largeCount - 1) : row.largeCount,
    });
    return null;
  },
});
