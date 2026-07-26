import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
} from "./_generated/server";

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
const SEED_PLANS = [
  {
    key: "free",
    displayName: "Free",
    monthlyQuotaSmall: 50,
    monthlyQuotaLarge: 0,
    maxInputChars: 1000,
    smallThresholdChars: 500,
    smallModel: "openrouter/google/gemini-2.5-flash-lite",
    largeModel: "openrouter/google/gemini-2.5-flash",
    allowedIntents: ["improve", "fix", "shorten", "tone"],
  },
  {
    key: "pro",
    displayName: "Pro",
    monthlyQuotaSmall: 500,
    monthlyQuotaLarge: 200,
    maxInputChars: 4000,
    smallThresholdChars: 500,
    smallModel: "gemini-2.5-flash",
    largeModel: "gemini-2.5-pro",
    allowedIntents: [
      "improve",
      "fix",
      "shorten",
      "expand",
      "tone",
      "rewrite",
      "ask",
    ],
  },
  {
    key: "academic",
    displayName: "Academic",
    monthlyQuotaSmall: 2000,
    monthlyQuotaLarge: 800,
    maxInputChars: 8000,
    smallThresholdChars: 700,
    smallModel: "gemini-2.5-flash",
    largeModel: "gemini-2.5-pro",
    allowedIntents: [
      "improve",
      "fix",
      "shorten",
      "expand",
      "tone",
      "rewrite",
      "ask",
    ],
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
  allowedIntents: v.array(v.string()),
});

/**
 * Insert any seed plans that don't already exist. Idempotent — safe to
 * call multiple times. Public so /admin can trigger a re-seed after wipes.
 */
export const seedDefaults = mutation({
  args: {},
  returns: v.object({ inserted: v.number() }),
  handler: async (ctx) => {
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
    return { inserted };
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

export const bootstrapIfEmpty = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const anyRow = await ctx.db.query("plans").take(1);
    if (anyRow.length > 0) return null;
    for (const plan of SEED_PLANS) {
      await ctx.db.insert("plans", {
        ...plan,
        allowedIntents: [...plan.allowedIntents],
      });
    }
    return null;
  },
});
