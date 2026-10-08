import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type QueryCtx } from "../_generated/server";
import { loadEffectivePlanKey } from "../billing/resourceQuota";
import {
  addCredits,
  type CreditAccount,
  featureCreditCost,
  findSpend,
  getBalance,
  hasLedgerEntry,
  hasTeamPlan,
} from "../credits";
import { insertMissingPlans } from "../plans";
import { rateLimiter } from "../rateLimiter";
import { getMembership } from "../workspaces";
import {
  type AiFeature,
  FEATURE_NAMES,
  intentLiteral,
  LARGE_TIER_MULTIPLIER,
} from "./intents";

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
 *   - Once the tier's monthly quota is used up, spend prepaid credits
 *     (the feature's credit cost, × LARGE_TIER_MULTIPLIER on the large
 *     tier); throw only when the balance is short
 */

const FREE_PLAN_KEY = "free";

const paidWithValidator = v.union(v.literal("quota"), v.literal("credits"));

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

/**
 * Which credit account pays for an AI action: the request's workspace
 * (given, or the document's) when it is on a Team plan and the user is
 * a member of it; otherwise the user's own.
 */
export async function creditAccountFor(
  ctx: QueryCtx,
  userId: Id<"users">,
  workspaceId: Id<"workspaces"> | undefined,
  documentId: Id<"documents"> | undefined,
): Promise<CreditAccount> {
  const wsId =
    workspaceId ??
    (documentId ? (await ctx.db.get(documentId))?.workspaceId : undefined);
  if (
    wsId !== undefined &&
    (await getMembership(ctx, wsId, userId)) !== null &&
    (await hasTeamPlan(ctx, wsId))
  ) {
    return { workspaceId: wsId };
  }
  return { userId };
}

export const checkAndConsume = internalMutation({
  args: {
    userId: v.id("users"),
    textLength: v.number(),
    intent: intentLiteral,
    feature: v.string(),
    /** Ledger ref for a credit spend, so its refund can be matched. */
    requestId: v.optional(v.string()),
    /** Where the action runs; picks the credit account (see creditAccountFor). */
    workspaceId: v.optional(v.id("workspaces")),
    documentId: v.optional(v.id("documents")),
  },
  returns: v.object({
    model: v.string(),
    tier: v.union(v.literal("small"), v.literal("large")),
    planKey: v.string(),
    paidWith: paidWithValidator,
    /** Credits deducted; 0 when paid from the monthly quota. */
    creditCost: v.number(),
  }),
  handler: async (
    ctx,
    { userId, textLength, intent, feature, requestId, workspaceId, documentId },
  ) => {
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
        `${FEATURE_NAMES[feature as AiFeature] ?? "This AI action"} isn't on your ` +
          `${plan.displayName} plan. Upgrade your plan to use it.`,
      );
    }

    // Tier selection.
    const tier: "small" | "large" =
      textLength <= plan.smallThresholdChars ? "small" : "large";
    const quota = tier === "small" ? plan.monthlyQuotaSmall : plan.monthlyQuotaLarge;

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
    const model =
      plan.featureModels?.[feature] ??
      (tier === "small" ? plan.smallModel : plan.largeModel);

    // Quota used up (or the plan has none for this tier): credits extend
    // the amount. The intent gate above already ran, so credits never
    // unlock an action the plan doesn't include.
    if (currentCount >= quota) {
      const creditCost =
        (await featureCreditCost(ctx, feature)) *
        (tier === "large" ? LARGE_TIER_MULTIPLIER : 1);
      const account = await creditAccountFor(ctx, userId, workspaceId, documentId);
      if ((await getBalance(ctx, account)) >= creditCost) {
        // A 0-cost (admin-set free) action writes no ledger row.
        if (creditCost > 0) {
          await addCredits(ctx, account, -creditCost, "spend", requestId, userId);
        }
        return {
          model,
          tier,
          planKey: plan.key,
          paidWith: "credits" as const,
          creditCost,
        };
      }
      const kind = tier === "small" ? "standard" : "premium";
      if (account.workspaceId !== undefined) {
        throw new ConvexError(
          `Monthly ${kind} quota reached and the workspace has too few AI credits ` +
            `(${creditCost} per ${kind} action). Ask a workspace admin to buy more.`,
        );
      }
      throw new ConvexError(
        quota <= 0
          ? `The ${plan.displayName} plan doesn't include ${kind} AI actions. ` +
              `Upgrade, or buy AI credits (${creditCost} per ${kind} action) on your subscription page.`
          : `Monthly ${kind} quota reached ` +
              `(${quota} ${tier} actions on ${plan.displayName}). ` +
              `Resets on the 1st of next month, or buy AI credits on your subscription page.`,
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

    return {
      model,
      tier,
      planKey: plan.key,
      paidWith: "quota" as const,
      creditCost: 0,
    };
  },
});

/**
 * Roll back a reserved counter when the LLM call fails after the
 * increment (e.g. provider error, timeout). Idempotent-ish: won't decrement
 * below 0. A credit-paid run gets its credits back instead, once per
 * requestId, into the account its spend row names.
 */
export const refund = internalMutation({
  args: {
    userId: v.id("users"),
    tier: v.union(v.literal("small"), v.literal("large")),
    paidWith: v.optional(paidWithValidator),
    creditCost: v.optional(v.number()),
    requestId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { userId, tier, paidWith, creditCost, requestId }) => {
    if (paidWith === "credits") {
      if (!creditCost || !requestId) return null;
      const spend = await findSpend(ctx, requestId);
      if (!spend || (await hasLedgerEntry(ctx, requestId, "refund"))) {
        return null;
      }
      const account: CreditAccount =
        spend.workspaceId !== undefined
          ? { workspaceId: spend.workspaceId }
          : { userId: spend.userId ?? userId };
      await addCredits(ctx, account, -spend.delta, "refund", requestId, userId);
      return null;
    }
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
