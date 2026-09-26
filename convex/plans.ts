import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, query, type MutationCtx } from "./_generated/server";

/**
 * Plan definitions. Nothing here is authoritative — it just seeds the
 * `plans` table on first run. Admins change plans by editing rows via
 * the /admin dashboard (or the Convex dashboard); this file is a fallback.
 *
 * Cost tiering:
 *   Free      -> OpenRouter (cheapest small models, no premium tier)
 *   Pro       -> Google Gemini direct (flash + pro)
 *   Academic  -> Google Gemini direct (flash + pro)
 *
 * The rationale is that paying users get lower latency and slightly
 * higher quality by hitting Google directly, while free users are routed
 * through OpenRouter so we can pick the cheapest model available at any
 * time without redeploying.
 */
export const SEED_PLANS = [
  {
    key: "free",
    displayName: "Free",
    monthlyQuotaSmall: 50,
    monthlyQuotaLarge: 0,
    maxInputChars: 1000,
    smallThresholdChars: 500,
    smallModel: "openrouter/google/gemma-4-26b-a4b-it:free",
    largeModel: "openrouter/google/gemma-4-31b-it:free",
    allowedIntents: [
      "improve",
      "fix",
      "shorten",
      "tone",
      "chat",
      "simplify",
    ],
    // Phase 7 resource caps. undefined = unlimited.
    maxDocuments: 5,
    maxFileStorageMb: 25,
    monthlyResearchQueries: 20,
    // Free plans skip SNAP entirely; no price / no priceId.
  },
  {
    key: "pro",
    displayName: "Pro",
    monthlyQuotaSmall: 500,
    monthlyQuotaLarge: 200,
    maxInputChars: 4000,
    smallThresholdChars: 500,
    smallModel: "gemini-3.1-flash-lite",
    largeModel: "gemini-3.8-flash",
    allowedIntents: [
      "improve",
      "fix",
      "shorten",
      "expand",
      "tone",
      "rewrite",
      "ask",
      "continue",
      "outline",
      "chat",
      "humanize",
      "simplify",
      "formalize",
      "professional",
      "creative",
      "introduction",
      "conclusion",
      "title",
      "abstract",
    ],
    maxDocuments: 100,
    maxFileStorageMb: 500,
    monthlyResearchQueries: 500,
    // Prices default to $12/mo, $120/yr (2 months free). Admins can
    // adjust via /admin/subscriptions. snapPriceId* stays undefined
    // until the operator pastes their SNAP-dashboard price ids.
    priceMonthlyCents: 1200,
    priceYearlyCents: 12000,
  },
  {
    key: "academic",
    displayName: "Academic",
    monthlyQuotaSmall: 2000,
    monthlyQuotaLarge: 800,
    maxInputChars: 8000,
    smallThresholdChars: 700,
    smallModel: "gemini-3.1-flash-lite",
    largeModel: "gemini-3.8-flash",
    allowedIntents: [
      "improve",
      "fix",
      "shorten",
      "expand",
      "tone",
      "rewrite",
      "ask",
      "continue",
      "outline",
      "chat",
      "humanize",
      "simplify",
      "formalize",
      "professional",
      "creative",
      "introduction",
      "conclusion",
      "title",
      "abstract",
    ],
    maxDocuments: 500,
    maxFileStorageMb: 2000,
    monthlyResearchQueries: 2000,
    priceMonthlyCents: 2500,
    priceYearlyCents: 25000,
  },
  {
    key: "team",
    displayName: "Team",
    monthlyQuotaSmall: 5000,
    monthlyQuotaLarge: 2000,
    maxInputChars: 12000,
    smallThresholdChars: 1000,
    smallModel: "gemini-3.1-flash-lite",
    largeModel: "gemini-3.8-flash",
    allowedIntents: [
      "improve",
      "fix",
      "shorten",
      "expand",
      "tone",
      "rewrite",
      "ask",
      "continue",
      "outline",
      "chat",
      "humanize",
      "simplify",
      "formalize",
      "professional",
      "creative",
      "introduction",
      "conclusion",
      "title",
      "abstract",
    ],
    maxDocuments: undefined,
    maxFileStorageMb: 10000,
    monthlyResearchQueries: undefined,
    priceMonthlyCents: 5000,
    priceYearlyCents: 50000,
  },
] as const;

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
  featureModels: v.optional(v.record(v.string(), v.string())),
  allowedIntents: v.array(v.string()),
  maxDocuments: v.optional(v.number()),
  maxFileStorageMb: v.optional(v.number()),
  monthlyResearchQueries: v.optional(v.number()),
  priceMonthlyCents: v.optional(v.number()),
  priceYearlyCents: v.optional(v.number()),
  snapPriceIdMonthly: v.optional(v.string()),
  snapPriceIdYearly: v.optional(v.string()),
});

/**
 * Insert any seed plans that don't already exist. Never touches existing
 * rows — admin edits (removed intents, caps cleared to unlimited) stick.
 * Shared by `seedDefaults`, `admin.seedPlans` and the ai/quota auto-seed.
 */
export async function insertMissingPlans(ctx: MutationCtx): Promise<number> {
  let inserted = 0;
  for (const plan of SEED_PLANS) {
    const existing = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", plan.key))
      .unique();
    if (existing === null) {
      await ctx.db.insert("plans", {
        ...plan,
        allowedIntents: [...plan.allowedIntents],
      });
      inserted++;
    }
  }
  return inserted;
}

/** Internal: admins go through `admin.seedPlans`. Idempotent. */
export const seedDefaults = internalMutation({
  args: {},
  returns: v.object({ inserted: v.number() }),
  handler: async (ctx) => {
    return { inserted: await insertMissingPlans(ctx) };
  },
});

export const list = query({
  args: {},
  returns: v.array(planShape),
  handler: async (ctx) => {
    return await ctx.db.query("plans").collect();
  },
});

/**
 * Internal helper: resolves a plan by key. If missing (e.g. Free was
 * never seeded), falls back to the seed defaults for that key.
 */
export async function getPlanByKey(
  ctx: {
    db: {
      query: (t: "plans") => {
        withIndex: (
          name: "by_key",
          fn: (q: { eq: (f: "key", v: string) => unknown }) => unknown,
        ) => { unique: () => Promise<Doc<"plans"> | null> };
      };
    };
  },
  key: string,
): Promise<Doc<"plans"> | null> {
  const row = await ctx.db
    .query("plans")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  return row;
}

// bootstrapIfEmpty was removed once auto-seed landed in ai/quota.ts —
// the admin dashboard "Seed defaults" button calls `admin.seedPlans`.
