import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { getProvider, requireSiteUrl } from "./billing/provider";
import { isLiveSubscription } from "./billing/resourceQuota";

/**
 * Public billing surface: checkout, cancel, resume, portal, and the
 * queries backing /dashboard/subscription. Every action re-authenticates
 * the caller against Convex auth *and* verifies the subscription row
 * they're acting on belongs to them before touching SNAP.
 *
 * The free plan bypasses SNAP entirely — `switchToFree` is a plain
 * mutation that patches userSubscriptions.planKey. Every paid plan
 * requires a live SNAP subscription id which is written back by the
 * webhook.
 */

const statusUnion = v.union(
  v.literal("incomplete"),
  v.literal("incomplete_expired"),
  v.literal("trialing"),
  v.literal("active"),
  v.literal("past_due"),
  v.literal("canceled"),
);

const intervalUnion = v.union(v.literal("month"), v.literal("year"));

// ─── Queries ───────────────────────────────────────────────────────

export const mySubscription = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      planKey: v.string(),
      planName: v.string(),
      status: v.optional(statusUnion),
      interval: v.optional(intervalUnion),
      currentPeriodEnd: v.optional(v.number()),
      cancelAtPeriodEnd: v.optional(v.boolean()),
      trialEndsAt: v.optional(v.number()),
      snapSubscriptionId: v.optional(v.string()),
      hasSnapCustomer: v.boolean(),
      latestInvoiceUrl: v.optional(v.string()),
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
    return {
      planKey,
      planName: plan?.displayName ?? planKey,
      status: sub?.status,
      interval: sub?.interval,
      currentPeriodEnd: sub?.currentPeriodEnd,
      cancelAtPeriodEnd: sub?.cancelAtPeriodEnd,
      trialEndsAt: sub?.trialEndsAt,
      snapSubscriptionId: sub?.snapSubscriptionId,
      hasSnapCustomer: Boolean(sub?.snapCustomerId),
      latestInvoiceUrl: sub?.latestInvoiceUrl,
    };
  },
});

export const myInvoices = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      _id: v.id("invoices"),
      _creationTime: v.number(),
      amountCents: v.number(),
      currency: v.string(),
      status: v.union(
        v.literal("draft"),
        v.literal("open"),
        v.literal("paid"),
        v.literal("void"),
        v.literal("payment_failed"),
      ),
      hostedUrl: v.optional(v.string()),
      paidAt: v.optional(v.number()),
      dueAt: v.optional(v.number()),
      updatedAt: v.number(),
    }),
  ),
  handler: async (ctx, { limit }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const rows = await ctx.db
      .query("invoices")
      .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
      .order("desc")
      .take(Math.min(100, limit ?? 25));
    // Workspace-scoped invoices carry both a userId (owner) and a
    // workspaceId — filter them out here so they don't leak into the
    // personal invoice list. Phase 9.2 review fix #4 makes the
    // workspace path leave userId unset, but historical rows created
    // before that fix land here otherwise.
    const personalOnly = rows.filter((r) => r.workspaceId === undefined);
    return personalOnly.map((r) => ({
      _id: r._id,
      _creationTime: r._creationTime,
      amountCents: r.amountCents,
      currency: r.currency,
      status: r.status,
      hostedUrl: r.hostedUrl,
      paidAt: r.paidAt,
      dueAt: r.dueAt,
      updatedAt: r.updatedAt,
    }));
  },
});

// ─── Internal helpers used by actions ──────────────────────────────

export const getUserSubForAction = internalQuery({
  args: { userId: v.id("users") },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("userSubscriptions"),
      snapSubscriptionId: v.optional(v.string()),
      snapCustomerId: v.optional(v.string()),
      planKey: v.string(),
    }),
  ),
  handler: async (ctx, { userId }) => {
    const sub = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (sub === null) return null;
    return {
      _id: sub._id,
      snapSubscriptionId: sub.snapSubscriptionId,
      snapCustomerId: sub.snapCustomerId,
      planKey: sub.planKey,
    };
  },
});

export const getPlanForAction = internalQuery({
  args: { planKey: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      key: v.string(),
      displayName: v.string(),
      snapPriceIdMonthly: v.optional(v.string()),
      snapPriceIdYearly: v.optional(v.string()),
      priceMonthlyCents: v.optional(v.number()),
      priceYearlyCents: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, { planKey }) => {
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", planKey))
      .unique();
    if (plan === null) return null;
    return {
      key: plan.key,
      displayName: plan.displayName,
      snapPriceIdMonthly: plan.snapPriceIdMonthly,
      snapPriceIdYearly: plan.snapPriceIdYearly,
      priceMonthlyCents: plan.priceMonthlyCents,
      priceYearlyCents: plan.priceYearlyCents,
    };
  },
});

export const getCheckoutContext = internalQuery({
  args: { userId: v.id("users") },
  returns: v.object({
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    snapCustomerId: v.optional(v.string()),
    hasLiveSubscription: v.boolean(),
  }),
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    const sub = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    return {
      email: user?.email,
      name: user?.name,
      snapCustomerId: sub?.snapCustomerId,
      hasLiveSubscription: isLiveSubscription(sub),
    };
  },
});

/**
 * Stores the SNAP customer id and, once created, the pending
 * subscription. The row stays unentitled (`incomplete`) until the
 * webhook sees the first invoice paid.
 */
export const recordCheckout = internalMutation({
  args: {
    userId: v.id("users"),
    snapCustomerId: v.string(),
    pending: v.optional(
      v.object({
        snapSubscriptionId: v.string(),
        planKey: v.string(),
        interval: intervalUnion,
        latestInvoiceId: v.string(),
        latestInvoiceUrl: v.string(),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { userId, snapCustomerId, pending }) => {
    const existing = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    // Re-checked here: a webhook may have activated a sub since
    // startCheckout's check, and overwriting it would drop paid access.
    if (pending && isLiveSubscription(existing)) {
      throw new ConvexError(
        "You already have a paid subscription. Cancel it before starting a new one.",
      );
    }
    const fields = pending
      ? {
          snapCustomerId,
          ...pending,
          status: "incomplete" as const,
          // Leftovers from a previous subscription.
          currentPeriodEnd: undefined,
          cancelAtPeriodEnd: undefined,
          trialEndsAt: undefined,
          lastEventAt: undefined,
        }
      : { snapCustomerId };
    if (existing === null) {
      await ctx.db.insert("userSubscriptions", {
        userId,
        planKey: "free",
        since: Date.now(),
        ...fields,
      });
    } else {
      await ctx.db.patch(existing._id, fields);
    }
    return null;
  },
});

export const patchCancelIntent = internalMutation({
  args: {
    subscriptionId: v.id("userSubscriptions"),
    cancelAtPeriodEnd: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { subscriptionId, cancelAtPeriodEnd }) => {
    await ctx.db.patch(subscriptionId, { cancelAtPeriodEnd });
    return null;
  },
});

// ─── Public mutations ──────────────────────────────────────────────

/**
 * Switch the caller to the free plan without hitting SNAP. If they
 * already have a paid subscription, this does NOT cancel it — callers
 * should hit `cancel` first. The webhook is authoritative for paid
 * state anyway, so this mutation only affects the free path.
 */
export const switchToFree = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const existing = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (existing === null) {
      await ctx.db.insert("userSubscriptions", {
        userId,
        planKey: "free",
        since: Date.now(),
      });
    } else if (
      existing.planKey !== "free" &&
      existing.snapSubscriptionId === undefined
    ) {
      // No paid SNAP subscription attached — safe to flip locally.
      await ctx.db.patch(existing._id, { planKey: "free" });
    }
    return null;
  },
});

// ─── Public actions ────────────────────────────────────────────────

export const startCheckout = action({
  args: {
    planKey: v.string(),
    interval: intervalUnion,
    successUrl: v.string(),
    cancelUrl: v.string(),
  },
  // `checkoutUrl` is the first invoice's SNAP payment page. successUrl /
  // cancelUrl are unused: SNAP's hosted invoice takes no redirect URLs.
  returns: v.object({ checkoutUrl: v.string() }),
  handler: async (ctx, { planKey, interval }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    if (planKey === "free") {
      throw new ConvexError("Free plan does not require checkout");
    }
    const plan = await ctx.runQuery(internal.billing.getPlanForAction, {
      planKey,
    });
    if (plan === null) throw new ConvexError(`Unknown plan: ${planKey}`);
    const priceCents =
      interval === "month" ? plan.priceMonthlyCents : plan.priceYearlyCents;
    const snapPriceId =
      interval === "month"
        ? plan.snapPriceIdMonthly
        : plan.snapPriceIdYearly;
    if (priceCents === undefined || priceCents <= 0) {
      throw new ConvexError(
        `Plan ${plan.displayName} has no price configured for ${interval}. Set priceMonthlyCents / priceYearlyCents in /admin/subscriptions.`,
      );
    }
    // SNAP price id is what actually binds the checkout to a recurring
    // subscription on the SNAP side. Without it, checkout would run
    // as a one-off payment. Refuse before the network call.
    if (snapPriceId === undefined || snapPriceId.length === 0) {
      throw new ConvexError(
        `Plan ${plan.displayName} has no SNAP ${interval}ly price id configured. Paste one from the SNAP dashboard into /admin/subscriptions.`,
      );
    }
    const context = await ctx.runQuery(internal.billing.getCheckoutContext, {
      userId,
    });
    // A second subscription would bill twice; plan changes go through
    // cancel first.
    if (context.hasLiveSubscription) {
      throw new ConvexError(
        "You already have a paid subscription. Cancel it before starting a new one.",
      );
    }
    const provider = getProvider();
    let snapCustomerId = context.snapCustomerId;
    if (snapCustomerId === undefined) {
      snapCustomerId = (
        await provider.createCustomer({
          email: context.email,
          name: context.name,
          metadata: { userId },
          idempotencyKey: `customer:user:${userId}`,
        })
      ).id;
      // Stored right away so a failed subscription call can't orphan it.
      await ctx.runMutation(internal.billing.recordCheckout, {
        userId,
        snapCustomerId,
      });
    }
    const created = await provider.createSubscription({
      customerId: snapCustomerId,
      priceId: snapPriceId,
      metadata: { userId, planKey: plan.key, interval },
      // Business-scoped idempotency: same user + plan + interval + hour
      // window collapses accidental double-submits into one subscription.
      idempotencyKey: `subscription:${userId}:${plan.key}:${interval}:${Math.floor(Date.now() / (60 * 60 * 1000))}`,
    });
    await ctx.runMutation(internal.billing.recordCheckout, {
      userId,
      snapCustomerId,
      pending: {
        snapSubscriptionId: created.subscriptionId,
        planKey: plan.key,
        interval,
        latestInvoiceId: created.invoiceId,
        latestInvoiceUrl: created.payUrl,
      },
    });
    return { checkoutUrl: created.payUrl };
  },
});

/**
 * Cancel the caller's active subscription. Default is `atPeriodEnd`
 * so the user keeps access until the current billing period ends —
 * pass `immediate: true` to terminate right away.
 */
export const cancel = action({
  args: { immediate: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { immediate }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const sub = await ctx.runQuery(internal.billing.getUserSubForAction, {
      userId,
    });
    if (sub === null || !sub.snapSubscriptionId) {
      throw new ConvexError("No paid subscription to cancel");
    }
    // No fixed idempotency key: a stable one would make the provider
    // replay the first cancel after a cancel → resume → cancel sequence.
    await getProvider().cancelSubscription(sub.snapSubscriptionId, {
      atPeriodEnd: !immediate,
    });
    // Optimistic patch — the webhook will also fire.
    await ctx.runMutation(internal.billing.patchCancelIntent, {
      subscriptionId: sub._id,
      cancelAtPeriodEnd: !immediate,
    });
    return null;
  },
});

export const resume = action({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const sub = await ctx.runQuery(internal.billing.getUserSubForAction, {
      userId,
    });
    if (sub === null || !sub.snapSubscriptionId) {
      throw new ConvexError("No subscription to resume");
    }
    await getProvider().resumeSubscription(sub.snapSubscriptionId);
    await ctx.runMutation(internal.billing.patchCancelIntent, {
      subscriptionId: sub._id,
      cancelAtPeriodEnd: false,
    });
    return null;
  },
});

export const openPortal = action({
  args: { returnUrl: v.string() },
  returns: v.object({ portalUrl: v.string() }),
  handler: async (ctx, { returnUrl }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const sub = await ctx.runQuery(internal.billing.getUserSubForAction, {
      userId,
    });
    if (sub === null || !sub.snapCustomerId) {
      throw new ConvexError("Complete a checkout first to enable the customer portal");
    }
    const session = await getProvider().createPortalSession({
      customerId: sub.snapCustomerId,
      returnUrl: requireSiteUrl(returnUrl),
      expiresInSeconds: 60 * 60, // 1h
    });
    return { portalUrl: session.url };
  },
});

// ─── Public plans query (for /dashboard/subscription plan cards) ───

export const publicPlans = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("plans"),
      key: v.string(),
      displayName: v.string(),
      monthlyQuotaSmall: v.number(),
      monthlyQuotaLarge: v.number(),
      maxInputChars: v.number(),
      maxDocuments: v.optional(v.number()),
      maxFileStorageMb: v.optional(v.number()),
      monthlyResearchQueries: v.optional(v.number()),
      priceMonthlyCents: v.optional(v.number()),
      priceYearlyCents: v.optional(v.number()),
      hasPaidCheckout: v.boolean(),
      allowedIntents: v.array(v.string()),
    }),
  ),
  handler: async (ctx) => {
    const rows: Doc<"plans">[] = await ctx.db.query("plans").collect();
    return rows.map((r) => ({
      _id: r._id,
      key: r.key,
      displayName: r.displayName,
      monthlyQuotaSmall: r.monthlyQuotaSmall,
      monthlyQuotaLarge: r.monthlyQuotaLarge,
      maxInputChars: r.maxInputChars,
      maxDocuments: r.maxDocuments,
      maxFileStorageMb: r.maxFileStorageMb,
      monthlyResearchQueries: r.monthlyResearchQueries,
      priceMonthlyCents: r.priceMonthlyCents,
      priceYearlyCents: r.priceYearlyCents,
      hasPaidCheckout:
        (r.snapPriceIdMonthly !== undefined && r.snapPriceIdMonthly.length > 0) ||
        (r.snapPriceIdYearly !== undefined && r.snapPriceIdYearly.length > 0) ||
        ((r.priceMonthlyCents ?? 0) > 0 || (r.priceYearlyCents ?? 0) > 0),
      allowedIntents: r.allowedIntents,
    }));
  },
});
