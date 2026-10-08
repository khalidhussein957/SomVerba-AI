import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalMutation,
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
import { effectivePlanKey } from "./billing/resourceQuota";
import schema from "./schema";
import { getWorkspaceSubscription } from "./workspaceBilling";
import { requireWorkspaceRole, requireWorkspaceRoleFor } from "./workspaces";

/**
 * Prepaid AI credits. Bought once through a one-time checkout, spent by
 * `ai/quota.checkAndConsume` only after the plan's monthly quota for the
 * action's tier is used up. They never expire and never unlock actions
 * outside the plan's `allowedIntents`.
 *
 * An account is a user's (Individual/Pro/Academic) or a Team
 * workspace's: AI work done in a Team workspace by one of its members
 * spends the workspace balance (see `ai/quota.creditAccountFor`).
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

export type CreditAccount =
  | { userId: Id<"users">; workspaceId?: undefined }
  | { workspaceId: Id<"workspaces">; userId?: undefined };

async function balanceRow(
  ctx: QueryCtx,
  { userId, workspaceId }: CreditAccount,
): Promise<Doc<"creditBalances"> | null> {
  return userId !== undefined
    ? await ctx.db
        .query("creditBalances")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique()
    : await ctx.db
        .query("creditBalances")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique();
}

export async function getBalance(
  ctx: QueryCtx,
  account: CreditAccount,
): Promise<number> {
  return (await balanceRow(ctx, account))?.balance ?? 0;
}

/** Apply `delta` to the account's balance and record it in the ledger,
 *  attributed to `actorUserId`. */
export async function addCredits(
  ctx: MutationCtx,
  account: CreditAccount,
  delta: number,
  reason: Doc<"creditLedger">["reason"],
  ref: string | undefined,
  actorUserId: Id<"users">,
): Promise<void> {
  const keys =
    account.userId !== undefined
      ? { userId: account.userId }
      : { workspaceId: account.workspaceId };
  const row = await balanceRow(ctx, account);
  if (row === null) {
    await ctx.db.insert("creditBalances", { ...keys, balance: delta });
  } else {
    await ctx.db.patch(row._id, { balance: row.balance + delta });
  }
  await ctx.db.insert("creditLedger", {
    ...keys,
    actorUserId,
    delta,
    reason,
    ref,
    createdAt: Date.now(),
  });
}

/** Does the workspace's subscription currently entitle it to a Team plan? */
export async function hasTeamPlan(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
): Promise<boolean> {
  const key = effectivePlanKey(await getWorkspaceSubscription(ctx, workspaceId));
  const plan = await ctx.db
    .query("plans")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  return plan?.isTeamPlan === true;
}

/** The ledger row a credit-paid AI request spent, if any. */
export async function findSpend(
  ctx: QueryCtx,
  requestId: string,
): Promise<Doc<"creditLedger"> | undefined> {
  const rows = await ctx.db
    .query("creditLedger")
    .withIndex("by_ref", (q) => q.eq("ref", requestId))
    .take(10);
  return rows.find((r) => r.reason === "spend");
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

type WebhookPayment = {
  metadata: Record<string, unknown>;
  paymentId: string | undefined;
  /** Set on checkout.session.completed (the session's own id). */
  checkoutId: string | undefined;
  amountCents: number | undefined;
  currency: string | undefined;
};

/**
 * The order a credit-pack webhook names: by `metadata.orderId`, else by
 * checkout id. `undefined` = names none (legacy checkout); `null` =
 * names one we don't have, or someone else's.
 */
async function findOrder(
  ctx: QueryCtx,
  { metadata, checkoutId }: WebhookPayment,
): Promise<Doc<"paymentOrders"> | null | undefined> {
  let order: Doc<"paymentOrders"> | null;
  if (typeof metadata.orderId === "string") {
    const id = ctx.db.normalizeId("paymentOrders", metadata.orderId);
    order = id === null ? null : await ctx.db.get(id);
  } else if (checkoutId !== undefined) {
    order = await ctx.db
      .query("paymentOrders")
      .withIndex("by_providerCheckoutId", (q) =>
        q.eq("providerCheckoutId", checkoutId),
      )
      .first();
    if (order === null) return undefined;
  } else {
    return undefined;
  }
  if (
    order !== null &&
    typeof metadata.userId === "string" &&
    metadata.userId !== order.userId
  ) {
    return null;
  }
  return order;
}

/**
 * Webhook side of `buyPack`: mark the order paid and grant its
 * snapshotted credits, once. Returns the user credited (or already
 * credited), undefined when the event is ignored.
 */
export async function fulfilCreditOrder(
  ctx: MutationCtx,
  payment: WebhookPayment,
): Promise<Id<"users"> | undefined> {
  const { paymentId, amountCents, currency } = payment;
  const order = await findOrder(ctx, payment);
  // ponytail: legacy metadata grant for checkouts opened before
  // paymentOrders shipped (sessions expire in 30 min, SNAP retries for
  // days); remove after 2026-10-31 together with grantCreditPack.
  if (order === undefined) {
    return await grantCreditPack(ctx, {
      paymentId,
      metadata: payment.metadata,
      amountCents,
    });
  }
  if (order === null) {
    console.warn("credit order: unknown or foreign order", paymentId);
    return undefined;
  }
  if (order.status === "paid") {
    // Paid by a completed checkout that didn't name its payment: this
    // is that payment, not a second one.
    if (paymentId !== undefined && order.providerPaymentId === undefined) {
      await ctx.db.patch(order._id, { providerPaymentId: paymentId });
    } else if (paymentId !== undefined && paymentId !== order.providerPaymentId) {
      console.warn(
        `credit order ${order._id}: second payment ${paymentId}, already paid by ${order.providerPaymentId}; refund it`,
      );
    }
    return order.userId;
  }
  if (amountCents === undefined) {
    console.warn(`credit order ${order._id}: payment has no amount`, paymentId);
    return undefined;
  }
  // A failed/expired order is still fulfilled by a full payment: the
  // money was taken.
  if (
    amountCents < order.amountCents ||
    (currency !== undefined && currency.toUpperCase() !== order.currency)
  ) {
    console.warn(
      `credit order ${order._id}: paid ${amountCents} ${currency ?? ""}, price ${order.amountCents} ${order.currency}; not granted`,
      paymentId,
    );
    await ctx.db.patch(order._id, { status: "failed" });
    return undefined;
  }
  await ctx.db.patch(order._id, {
    status: "paid",
    providerPaymentId: paymentId,
    paidAt: Date.now(),
  });
  // The order decides the account, never the checkout metadata.
  await addCredits(
    ctx,
    order.workspaceId !== undefined
      ? { workspaceId: order.workspaceId }
      : { userId: order.userId },
    order.credits,
    "purchase",
    order._id,
    order.userId,
  );
  return order.userId;
}

/** `payment.failed`: a pending order becomes failed (a later success
 *  still fulfils it). */
export async function failCreditOrder(
  ctx: MutationCtx,
  payment: WebhookPayment,
): Promise<Id<"users"> | undefined> {
  const order = await findOrder(ctx, payment);
  if (!order) return undefined;
  if (order.status === "pending") {
    await ctx.db.patch(order._id, { status: "failed" });
  }
  return order.userId;
}

/** Legacy: grant from checkout metadata (no order), once per payment. */
async function grantCreditPack(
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
  const priceCents = Number(str("priceCents") ?? pack.priceCents);
  if (amountCents === undefined || !(amountCents >= priceCents)) {
    console.warn(
      `credit pack ${pack.key}: paid ${amountCents} cents, price ${priceCents}; not granted`,
      paymentId,
    );
    return undefined;
  }
  if (await hasLedgerEntry(ctx, paymentId, "purchase")) return userId;
  await addCredits(ctx, { userId }, pack.credits, "purchase", paymentId, userId);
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
    return { balance: await getBalance(ctx, { userId }), recent };
  },
});

/** A workspace's credit balance and recent activity, for its members.
 *  Activity names the member (no emails). */
export const workspaceBalance = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({
    balance: v.number(),
    isTeam: v.boolean(),
    recent: v.array(
      v.object({
        _id: v.id("creditLedger"),
        delta: v.number(),
        reason: schema.tables.creditLedger.validator.fields.reason,
        createdAt: v.number(),
        actorName: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceRole(ctx, workspaceId, "viewer");
    const rows = await ctx.db
      .query("creditLedger")
      .withIndex("by_workspace_and_createdAt", (q) =>
        q.eq("workspaceId", workspaceId),
      )
      .order("desc")
      .take(10);
    const recent = [];
    for (const r of rows) {
      const actor = r.actorUserId ? await ctx.db.get(r.actorUserId) : null;
      recent.push({
        _id: r._id,
        delta: r.delta,
        reason: r.reason,
        createdAt: r.createdAt,
        actorName: actor?.name,
      });
    }
    return {
      balance: await getBalance(ctx, { workspaceId }),
      isTeam: await hasTeamPlan(ctx, workspaceId),
      recent,
    };
  },
});

/** Is the caller a member of any Team-plan workspace? (Subscription page
 *  note: their AI usage there draws on the workspace's credits.) */
export const inTeamWorkspace = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return false;
    const memberships = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(50);
    for (const m of memberships) {
      if (await hasTeamPlan(ctx, m.workspaceId)) return true;
    }
    return false;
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

/** A double-click within this window reuses the pending order. */
const ORDER_REUSE_MS = 5 * 60_000;

/** Creates (or reuses) a pending order, price/credits snapshotted now. */
export const createOrder = internalMutation({
  args: {
    userId: v.id("users"),
    packKey: v.string(),
    /** Buy for this workspace's account (admins of a Team workspace). */
    workspaceId: v.optional(v.id("workspaces")),
  },
  returns: v.object({ orderId: v.id("paymentOrders"), amountCents: v.number() }),
  handler: async (ctx, { userId, packKey, workspaceId }) => {
    if (workspaceId !== undefined) {
      await requireWorkspaceRoleFor(ctx, workspaceId, userId, "admin");
      if (!(await hasTeamPlan(ctx, workspaceId))) {
        throw new ConvexError("Workspace AI credits need a Team plan.");
      }
    }
    const pack = (await loadPacks(ctx)).find((p) => p.key === packKey);
    if (pack === undefined || !pack.active) {
      throw new ConvexError("This credit pack isn't available.");
    }
    const now = Date.now();
    const recent = await ctx.db
      .query("paymentOrders")
      .withIndex("by_userId_and_createdAt", (q) =>
        q.eq("userId", userId).gte("createdAt", now - ORDER_REUSE_MS),
      )
      .take(20);
    const reuse = recent.find(
      (o) =>
        o.status === "pending" &&
        o.workspaceId === workspaceId &&
        o.packKey === pack.key &&
        o.credits === pack.credits &&
        o.amountCents === pack.priceCents,
    );
    if (reuse !== undefined) {
      return { orderId: reuse._id, amountCents: reuse.amountCents };
    }
    const orderId = await ctx.db.insert("paymentOrders", {
      userId,
      workspaceId,
      type: "credit_pack",
      packKey: pack.key,
      productName: `${pack.credits} AI credits`,
      credits: pack.credits,
      amountCents: pack.priceCents,
      currency: "USD",
      status: "pending",
      provider: "snap",
      createdAt: now,
    });
    return { orderId, amountCents: pack.priceCents };
  },
});

export const setOrderCheckout = internalMutation({
  args: { orderId: v.id("paymentOrders"), providerCheckoutId: v.string() },
  returns: v.null(),
  handler: async (ctx, { orderId, providerCheckoutId }) => {
    await ctx.db.patch(orderId, { providerCheckoutId });
    return null;
  },
});

const EXPIRE_AFTER_MS = 24 * 60 * 60_000;
const EXPIRE_BATCH = 200;

/** Cron: pending orders older than a day become expired. */
export const expireOrders = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const stale = await ctx.db
      .query("paymentOrders")
      .withIndex("by_status_and_createdAt", (q) =>
        q.eq("status", "pending").lt("createdAt", Date.now() - EXPIRE_AFTER_MS),
      )
      .take(EXPIRE_BATCH);
    for (const o of stale) await ctx.db.patch(o._id, { status: "expired" });
    if (stale.length === EXPIRE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.credits.expireOrders, {});
    }
    return null;
  },
});

export const buyPack = action({
  args: { packKey: v.string(), workspaceId: v.optional(v.id("workspaces")) },
  returns: v.object({ checkoutUrl: v.string() }),
  handler: async (ctx, { packKey, workspaceId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const { orderId, amountCents } = await ctx.runMutation(
      internal.credits.createOrder,
      { userId, packKey, workspaceId },
    );
    const returnUrl = requireSiteUrl(
      workspaceId ? "/dashboard/workspace/billing" : "/dashboard/subscription",
    );
    const session = await getProvider().createOneTimeCheckout({
      amountCents,
      successUrl: `${returnUrl}?credits=1`,
      cancelUrl: `${returnUrl}?cancelled=1`,
      // userId is for support/debugging; the webhook trusts the order.
      metadata: { kind: "credit_pack", orderId, userId },
      // A reused order (double-click) gets SNAP's same session back.
      idempotencyKey: `credit_order:${orderId}`,
    });
    await ctx.runMutation(internal.credits.setOrderCheckout, {
      orderId,
      providerCheckoutId: session.id,
    });
    return { checkoutUrl: session.url };
  },
});
