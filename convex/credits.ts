import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalQuery,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  AI_FEATURES,
  type AiFeature,
  DEFAULT_CREDIT_COSTS,
  FEATURE_NAMES,
  LARGE_TIER_MULTIPLIER,
} from "./ai/intents";
import { getProvider, requireSiteUrl } from "./billing/provider";
import schema from "./schema";

/**
 * Prepaid AI credits. Bought once through a one-time checkout, spent by
 * `ai/quota.checkAndConsume` only after the plan's monthly quota for the
 * action's tier is used up. They never expire and never unlock actions
 * outside the plan's `allowedIntents`.
 */

/** Defaults; admins edit price/active per key in /admin/subscriptions.
 *  Credits per key are fixed — the webhook validates purchases by them. */
export const SEED_CREDIT_PACKS = [
  { key: "credits_100", credits: 100, priceCents: 200, active: true },
  { key: "credits_500", credits: 500, priceCents: 800, active: true },
  { key: "credits_1000", credits: 1000, priceCents: 1500, active: true },
] as const;

const packValidator = v.object({
  key: v.string(),
  credits: v.number(),
  priceCents: v.number(),
  active: v.boolean(),
});
type Pack = Infer<typeof packValidator>;

const ledgerDoc = v.object({
  _id: v.id("creditLedger"),
  _creationTime: v.number(),
  ...schema.tables.creditLedger.validator.fields,
});

/** Every seed pack, with the DB row's price/active when it exists. */
export async function loadPacks(ctx: QueryCtx): Promise<Pack[]> {
  const packs: Pack[] = [];
  for (const seed of SEED_CREDIT_PACKS) {
    const row = await ctx.db
      .query("creditPacks")
      .withIndex("by_key", (q) => q.eq("key", seed.key))
      .unique();
    packs.push(
      row === null
        ? { ...seed }
        : {
            key: row.key,
            credits: seed.credits,
            priceCents: row.priceCents,
            active: row.active,
          },
    );
  }
  return packs;
}

/** Insert missing seed packs; never touches existing rows. */
export async function insertMissingCreditPacks(
  ctx: MutationCtx,
): Promise<number> {
  let inserted = 0;
  for (const seed of SEED_CREDIT_PACKS) {
    const row = await ctx.db
      .query("creditPacks")
      .withIndex("by_key", (q) => q.eq("key", seed.key))
      .unique();
    if (row === null) {
      await ctx.db.insert("creditPacks", { ...seed });
      inserted++;
    }
  }
  return inserted;
}

/** Credits one small-tier action of `feature` costs: the admin override,
 *  else the default. */
export async function featureCreditCost(
  ctx: QueryCtx,
  feature: string,
): Promise<number> {
  const row = await ctx.db
    .query("creditCosts")
    .withIndex("by_feature", (q) => q.eq("feature", feature))
    .unique();
  return row?.cost ?? DEFAULT_CREDIT_COSTS[feature as AiFeature] ?? 1;
}

const costsValidator = v.object({
  largeTierMultiplier: v.number(),
  features: v.array(
    v.object({ feature: v.string(), name: v.string(), cost: v.number() }),
  ),
});

async function balanceRow(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Doc<"creditBalances"> | null> {
  return await ctx.db
    .query("creditBalances")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

export async function getBalance(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<number> {
  return (await balanceRow(ctx, userId))?.balance ?? 0;
}

/** Apply `delta` to the balance and record it in the ledger. */
export async function addCredits(
  ctx: MutationCtx,
  userId: Id<"users">,
  delta: number,
  reason: Doc<"creditLedger">["reason"],
  ref: string | undefined,
): Promise<void> {
  const row = await balanceRow(ctx, userId);
  if (row === null) {
    await ctx.db.insert("creditBalances", { userId, balance: delta });
  } else {
    await ctx.db.patch(row._id, { balance: row.balance + delta });
  }
  await ctx.db.insert("creditLedger", {
    userId,
    delta,
    reason,
    ref,
    createdAt: Date.now(),
  });
}

/** Does the ledger already hold a `reason` row for `ref`? */
export async function hasLedgerEntry(
  ctx: QueryCtx,
  ref: string,
  reason: Doc<"creditLedger">["reason"],
): Promise<boolean> {
  const rows = await ctx.db
    .query("creditLedger")
    .withIndex("by_ref", (q) => q.eq("ref", ref))
    .take(10);
  return rows.some((r) => r.reason === reason);
}

/**
 * Webhook side of `buyPack`: grant the pack's credits once per payment.
 * Returns the user credited, or undefined when the event is ignored
 * (unknown user/pack, credits mismatch, already granted).
 */
export async function grantCreditPack(
  ctx: MutationCtx,
  args: {
    paymentId: string | undefined;
    metadata: Record<string, unknown>;
    amountCents: number | undefined;
  },
): Promise<Id<"users"> | undefined> {
  const { paymentId, metadata, amountCents } = args;
  const str = (k: string) =>
    typeof metadata[k] === "string" ? (metadata[k] as string) : undefined;
  const rawUserId = str("userId");
  const userId = rawUserId ? ctx.db.normalizeId("users", rawUserId) : null;
  if (!paymentId || userId === null || (await ctx.db.get(userId)) === null) {
    console.warn("credit pack: missing payment id or unknown user", paymentId);
    return undefined;
  }
  const pack = (await loadPacks(ctx)).find((p) => p.key === str("packKey"));
  if (pack === undefined || String(pack.credits) !== str("credits")) {
    console.warn("credit pack: unknown pack or credits mismatch", paymentId);
    return undefined;
  }
  // Price at checkout time (buyPack puts it in the metadata), so an admin
  // price edit between checkout and payment doesn't strand the buyer.
  const priceCents = Number(str("priceCents") ?? pack.priceCents);
  if (amountCents === undefined || !(amountCents >= priceCents)) {
    console.warn(
      `credit pack ${pack.key}: paid ${amountCents} cents, price ${priceCents}; not granted`,
      paymentId,
    );
    return undefined;
  }
  if (await hasLedgerEntry(ctx, paymentId, "purchase")) return userId;
  await addCredits(ctx, userId, pack.credits, "purchase", paymentId);
  return userId;
}

// ─── Public API ────────────────────────────────────────────────────

export const myBalance = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({ balance: v.number(), recent: v.array(ledgerDoc) }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const recent = await ctx.db
      .query("creditLedger")
      .withIndex("by_user_and_createdAt", (q) => q.eq("userId", userId))
      .order("desc")
      .take(10);
    return { balance: await getBalance(ctx, userId), recent };
  },
});

export const packs = query({
  args: {},
  returns: v.array(packValidator),
  handler: async (ctx) => (await loadPacks(ctx)).filter((p) => p.active),
});

export const costs = query({
  args: {},
  returns: costsValidator,
  handler: async (ctx) => {
    // One row per feature at most, so this stays small.
    const rows = await ctx.db.query("creditCosts").take(AI_FEATURES.length);
    const overrides = new Map(rows.map((r) => [r.feature, r.cost]));
    return {
      largeTierMultiplier: LARGE_TIER_MULTIPLIER,
      features: AI_FEATURES.map((feature) => ({
        feature,
        name: FEATURE_NAMES[feature],
        cost: overrides.get(feature) ?? DEFAULT_CREDIT_COSTS[feature],
      })),
    };
  },
});

export const getPack = internalQuery({
  args: { packKey: v.string() },
  returns: v.union(v.null(), packValidator),
  handler: async (ctx, { packKey }) =>
    (await loadPacks(ctx)).find((p) => p.key === packKey) ?? null,
});

export const buyPack = action({
  args: { packKey: v.string() },
  returns: v.object({ checkoutUrl: v.string() }),
  handler: async (ctx, { packKey }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const pack = await ctx.runQuery(internal.credits.getPack, { packKey });
    if (pack === null || !pack.active) {
      throw new ConvexError("This credit pack isn't available.");
    }
    const returnUrl = requireSiteUrl("/dashboard/subscription");
    const session = await getProvider().createOneTimeCheckout({
      amountCents: pack.priceCents,
      successUrl: `${returnUrl}?credits=1`,
      cancelUrl: `${returnUrl}?cancelled=1`,
      metadata: {
        kind: "credit_pack",
        userId,
        packKey: pack.key,
        credits: String(pack.credits),
        priceCents: String(pack.priceCents),
      },
      // Same user + pack + price within a minute returns the same session
      // (double-click); price is in the key so an edit mid-minute can't
      // hit SNAP's "same key, different body" error.
      idempotencyKey: `credits:${userId}:${pack.key}:${pack.priceCents}:${Math.floor(Date.now() / 60_000)}`,
    });
    return { checkoutUrl: session.url };
  },
});
