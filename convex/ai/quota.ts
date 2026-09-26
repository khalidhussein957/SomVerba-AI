import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { loadEffectivePlanKey } from "../billing/resourceQuota";
import { insertMissingPlans } from "../plans";
import { rateLimiter } from "../rateLimiter";
import { intentLiteral } from "./intents";

// Names users see in plan-gate errors (features absent here read as
// "This AI action").
const FEATURE_LABELS: Record<string, string> = {
  chat: "The AI Assistant",
  "claim-detect": "Detect claims",
  "claim-evidence": "Find evidence",
  "ai-check": "AI check",
};

/**
 * Default-runtime quota gate. Called from `ai/rewrite:run` (Node action)
 * via `ctx.runMutation`. Every call either returns the model to use or
 * throws a friendly error the extension surfaces in its red card.
 *
 * Responsibilities:
 *   - Enforce burst rate limit (via @convex-dev/rate-limiter)
 *   - Resolve the user's plan (free unless the subscription is paid up)
 *   - Reject text longer than the plan's max
 *   - Reject intents the plan doesn't allow
 *   - Route to the plan's per-feature model, else small vs large by length
 *   - Increment the correct monthly usage counter (small vs large)
 *   - Throw when the plan's monthly quota is exhausted
 */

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

export const checkAndConsume = internalMutation({
  args: {
    userId: v.id("users"),
    textLength: v.number(),
    intent: intentLiteral,
    feature: v.string(),
  },
  returns: v.object({
    model: v.string(),
    tier: v.union(v.literal("small"), v.literal("large")),
    planKey: v.string(),
  }),
  handler: async (ctx, { userId, textLength, intent, feature }) => {
    // Burst gate. Cheap sanity check against abuse loops.
    await rateLimiter.limit(ctx, "aiAction", { key: userId, throws: true });

    // Resolve plan (or default to free). If plans have never been seeded,
    // seed them right here so the very first user's very first AI call
    // succeeds instead of throwing "not seeded".
    const planKey = await loadEffectivePlanKey(ctx, userId);
    let plan = await loadPlan(ctx, planKey);
    if (plan === null && planKey !== FREE_PLAN_KEY) {
      plan = await loadPlan(ctx, FREE_PLAN_KEY);
    }
    if (plan === null) {
      await insertMissingPlans(ctx);
      plan =
        (await loadPlan(ctx, planKey)) ??
        (await loadPlan(ctx, FREE_PLAN_KEY));
    }
    if (plan === null) {
      // Shouldn't happen — auto-seed populates the free plan — but stay safe.
      throw new ConvexError(
        "Plans are not seeded and auto-seed failed. Seed manually from /admin.",
      );
    }

    // Length gate.
    if (textLength > plan.maxInputChars) {
      throw new ConvexError(
        `Text is ${textLength} characters. Your ${plan.displayName} plan ` +
          `allows up to ${plan.maxInputChars} per request.`,
      );
    }

    // Feature gate.
    if (!plan.allowedIntents.includes(intent)) {
      throw new ConvexError(
        `${FEATURE_LABELS[feature] ?? "This AI action"} isn't on your ` +
          `${plan.displayName} plan. Upgrade your plan to use it.`,
      );
    }

    // Tier selection.
    const tier: "small" | "large" =
      textLength <= plan.smallThresholdChars ? "small" : "large";
    const quota = tier === "small" ? plan.monthlyQuotaSmall : plan.monthlyQuotaLarge;
    if (quota <= 0) {
      throw new ConvexError(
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
      throw new ConvexError(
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

    const model =
      plan.featureModels?.[feature] ??
      (tier === "small" ? plan.smallModel : plan.largeModel);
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
