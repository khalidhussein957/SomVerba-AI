import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server";
import { getProvider, requireSiteUrl } from "./billing/provider";
import {
  effectivePlanKey,
  isLiveSubscription,
} from "./billing/resourceQuota";
import { requireWorkspaceRole } from "./workspaces";

/**
 * Team-plan billing for workspaces. Mirrors `convex/billing.ts` but
 * every mutation/action is admin-scoped to a specific workspaceId and
 * the row lives in `workspaceSubscriptions` instead of
 * `userSubscriptions`.
 *
 * Seat model: a workspace's paid `seatCount` is the ceiling on how
 * many members it can carry. `countWorkspaceMembers` returns the live
 * count so the invite path (in `workspaces.ts` and
 * `workspaceInvitations.ts`) can refuse once the cap is hit. Free /
 * unsubscribed workspaces default to `FREE_WORKSPACE_SEATS` (or the
 * `plans.free.includedSeats` override) so the invite flow always has
 * a definite budget to check against.
 *
 * The SNAP webhook (`convex/billing/webhook.ts`) branches on
 * `metadata.workspaceId` — if present, events route into this table
 * instead of `userSubscriptions`.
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

// Fallback seat cap when neither the `plans.free` row nor the
// workspace's subscription specify one. `computeSeatLimit` prefers
// `plan.includedSeats` when a plans row exists AND either there's
// no sub row OR the sub is canceled; a live sub row's `seatCount`
// wins over both. Generous default so fresh teams can start
// collaborating without immediately hitting a wall.
const FREE_WORKSPACE_SEATS = 5;

// ─── Queries ───────────────────────────────────────────────────────

export const forWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  // Handler always returns the object shape (throws on unauthorized),
  // so the return validator is a plain object — no v.null() union.
  // Review fix #26.
  returns: v.object({
    planKey: v.string(),
    planName: v.string(),
    seatCount: v.number(),
    seatsInUse: v.number(),
    seatLimit: v.number(),
    status: v.optional(statusUnion),
    interval: v.optional(intervalUnion),
    currentPeriodEnd: v.optional(v.number()),
    cancelAtPeriodEnd: v.optional(v.boolean()),
    trialEndsAt: v.optional(v.number()),
    snapSubscriptionId: v.optional(v.string()),
    hasSnapCustomer: v.boolean(),
    latestInvoiceUrl: v.optional(v.string()),
    isAdmin: v.boolean(),
  }),
  handler: async (ctx, { workspaceId }) => {
    // Viewers + editors can see the plan + seat usage (drives the
    // seat-limit banner in Members). Only admins can act on it.
    // Phase 9.3.2: `role` may be derived from org membership rather
    // than a direct workspaceMembers row.
    const { role } = await requireWorkspaceRole(ctx, workspaceId, "viewer");
    const isAdmin = role === "admin";
    const sub = await getWorkspaceSubscription(ctx, workspaceId);
    const planKey = effectivePlanKey(sub);
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", planKey))
      .unique();
    const seatsInUse = await countWorkspaceMembers(ctx, workspaceId);
    const seatLimit = computeSeatLimit(plan, sub);
    return {
      planKey,
      planName: plan?.displayName ?? planKey,
      seatCount: sub?.seatCount ?? FREE_WORKSPACE_SEATS,
      seatsInUse,
      seatLimit,
      status: sub?.status,
      interval: sub?.interval,
      currentPeriodEnd: sub?.currentPeriodEnd,
      cancelAtPeriodEnd: sub?.cancelAtPeriodEnd,
      trialEndsAt: sub?.trialEndsAt,
      // Strip the SNAP subscription id for non-admins — it's an
      // internal identifier viewers don't need to see. Review #28.
      snapSubscriptionId: isAdmin ? sub?.snapSubscriptionId : undefined,
      hasSnapCustomer: Boolean(sub?.snapCustomerId),
      latestInvoiceUrl: sub?.latestInvoiceUrl,
      isAdmin,
    };
  },
});

export const invoicesFor = query({
  args: { workspaceId: v.id("workspaces"), limit: v.optional(v.number()) },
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
  handler: async (ctx, { workspaceId, limit }) => {
    // Admin-only — invoices carry customer PII beyond what the
    // seat-usage query exposes.
    await requireWorkspaceRole(ctx, workspaceId, "admin");
    const rows = await ctx.db
      .query("invoices")
      .withIndex("by_workspace_and_updated", (q) =>
        q.eq("workspaceId", workspaceId),
      )
      .order("desc")
      .take(Math.min(100, limit ?? 25));
    return rows.map((r) => ({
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

/**
 * Team-billing plan catalog — filters `plans` to just those flagged
 * `isTeamPlan`, so the workspace plan picker doesn't offer per-user
 * plans (pro/academic) that don't make sense for a team.
 */
export const teamPlans = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("plans"),
      key: v.string(),
      displayName: v.string(),
      monthlyQuotaSmall: v.number(),
      monthlyQuotaLarge: v.number(),
      includedSeats: v.optional(v.number()),
      perSeatMonthlyCents: v.optional(v.number()),
      perSeatYearlyCents: v.optional(v.number()),
      priceMonthlyCents: v.optional(v.number()),
      priceYearlyCents: v.optional(v.number()),
      hasPaidCheckout: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    // Bounded via take() per Convex guidelines even though `plans`
    // is small. Review fix #27.
    const rows = await ctx.db.query("plans").take(50);
    return rows
      .filter((r) => r.isTeamPlan === true)
      .map((r) => ({
        _id: r._id,
        key: r.key,
        displayName: r.displayName,
        monthlyQuotaSmall: r.monthlyQuotaSmall,
        monthlyQuotaLarge: r.monthlyQuotaLarge,
        includedSeats: r.includedSeats,
        perSeatMonthlyCents: r.perSeatMonthlyCents,
        perSeatYearlyCents: r.perSeatYearlyCents,
        priceMonthlyCents: r.priceMonthlyCents,
        priceYearlyCents: r.priceYearlyCents,
        hasPaidCheckout:
          (r.snapPriceIdMonthly !== undefined &&
            r.snapPriceIdMonthly.length > 0) ||
          (r.snapPriceIdYearly !== undefined &&
            r.snapPriceIdYearly.length > 0) ||
          (r.priceMonthlyCents ?? 0) > 0 ||
          (r.priceYearlyCents ?? 0) > 0,
      }));
  },
});

// ─── Internal helpers used by actions ──────────────────────────────

export const getSubForAction = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("workspaceSubscriptions"),
      snapSubscriptionId: v.optional(v.string()),
      snapCustomerId: v.optional(v.string()),
      snapSeatItemId: v.optional(v.string()),
      planKey: v.string(),
      seatCount: v.number(),
      status: v.optional(statusUnion),
      interval: v.optional(intervalUnion),
      seatsInUse: v.number(),
    }),
  ),
  handler: async (ctx, { workspaceId }) => {
    const sub = await getWorkspaceSubscription(ctx, workspaceId);
    if (sub === null) return null;
    return {
      _id: sub._id,
      snapSubscriptionId: sub.snapSubscriptionId,
      snapCustomerId: sub.snapCustomerId,
      snapSeatItemId: sub.snapSeatItemId,
      planKey: sub.planKey,
      seatCount: sub.seatCount,
      status: sub.status,
      interval: sub.interval,
      seatsInUse: await countWorkspaceMembers(ctx, workspaceId),
    };
  },
});

/** Admin check + what checkout needs, in one read. */
export const getCheckoutContext = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({
    workspaceName: v.string(),
    email: v.optional(v.string()),
    snapCustomerId: v.optional(v.string()),
    hasLiveSubscription: v.boolean(),
  }),
  handler: async (ctx, { workspaceId }) => {
    const { userId } = await requireWorkspaceRole(ctx, workspaceId, "admin");
    const workspace = await ctx.db.get(workspaceId);
    if (workspace === null) throw new ConvexError("Workspace not found");
    const user = await ctx.db.get(userId);
    const sub = await getWorkspaceSubscription(ctx, workspaceId);
    return {
      workspaceName: workspace.name,
      email: user?.email,
      snapCustomerId: sub?.snapCustomerId,
      hasLiveSubscription: isLiveSubscription(sub),
    };
  },
});

/**
 * Stores the SNAP customer id and, once created, the pending
 * subscription. `planKey` / `seatCount` describe what is being bought;
 * `effectivePlanKey` / `computeSeatLimit` ignore them until the webhook
 * marks the subscription active.
 */
export const recordCheckout = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    snapCustomerId: v.string(),
    pending: v.optional(
      v.object({
        snapSubscriptionId: v.string(),
        snapSeatItemId: v.optional(v.string()),
        planKey: v.string(),
        seatCount: v.number(),
        interval: intervalUnion,
        latestInvoiceId: v.string(),
        latestInvoiceUrl: v.string(),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, snapCustomerId, pending }) => {
    const existing = await getWorkspaceSubscription(ctx, workspaceId);
    if (pending === undefined) {
      if (existing === null) {
        await ctx.db.insert("workspaceSubscriptions", {
          workspaceId,
          planKey: "free",
          since: Date.now(),
          seatCount: FREE_WORKSPACE_SEATS,
          snapCustomerId,
        });
      } else {
        await ctx.db.patch(existing._id, { snapCustomerId });
      }
      return null;
    }
    // Re-checked here: a webhook may have activated a sub since
    // startCheckout's check, and overwriting it would drop paid access.
    if (isLiveSubscription(existing)) {
      throw new ConvexError(
        "This workspace already has a paid subscription. Cancel it before starting a new one.",
      );
    }
    const fields = {
      snapCustomerId,
      ...pending,
      status: "incomplete" as const,
      // Leftovers from a previous subscription.
      currentPeriodEnd: undefined,
      cancelAtPeriodEnd: undefined,
      trialEndsAt: undefined,
      lastEventAt: undefined,
    };
    if (existing === null) {
      await ctx.db.insert("workspaceSubscriptions", {
        workspaceId,
        since: Date.now(),
        ...fields,
      });
    } else {
      await ctx.db.patch(existing._id, fields);
    }
    return null;
  },
});

export const patchSeats = internalMutation({
  args: {
    subscriptionId: v.id("workspaceSubscriptions"),
    seatCount: v.number(),
    snapSeatItemId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { subscriptionId, seatCount, snapSeatItemId }) => {
    await ctx.db.patch(subscriptionId, { seatCount, snapSeatItemId });
    return null;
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
      includedSeats: v.optional(v.number()),
      perSeatMonthlyCents: v.optional(v.number()),
      perSeatYearlyCents: v.optional(v.number()),
      snapSeatPriceIdMonthly: v.optional(v.string()),
      snapSeatPriceIdYearly: v.optional(v.string()),
      isTeamPlan: v.optional(v.boolean()),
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
      includedSeats: plan.includedSeats,
      perSeatMonthlyCents: plan.perSeatMonthlyCents,
      perSeatYearlyCents: plan.perSeatYearlyCents,
      snapSeatPriceIdMonthly: plan.snapSeatPriceIdMonthly,
      snapSeatPriceIdYearly: plan.snapSeatPriceIdYearly,
      isTeamPlan: plan.isTeamPlan,
    };
  },
});

export const patchCancelIntent = internalMutation({
  args: {
    subscriptionId: v.id("workspaceSubscriptions"),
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
 * Downgrade a workspace to the free tier without hitting SNAP.
 *
 * Refuses (review fix #11) when a live SNAP subscription is attached:
 * callers must run `cancel` first so SNAP is the source of truth.
 * Silently no-op'ing here previously masked the failure behind a
 * green toast on the client.
 *
 * Also refuses (review fix #12) when the current member count
 * exceeds the free tier's seat cap — otherwise the admin would land
 * on a permanently over-cap workspace they can't invite into.
 */
export const switchToFree = mutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceRole(ctx, workspaceId, "admin");
    const existing = await getWorkspaceSubscription(ctx, workspaceId);
    if (existing === null || existing.planKey === "free") return null;
    if (existing.snapSubscriptionId !== undefined) {
      throw new ConvexError(
        "Cancel the paid subscription first — the workspace drops to Free automatically when SNAP acknowledges the cancellation.",
      );
    }
    const freePlan = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", "free"))
      .unique();
    const freeSeats = freePlan?.includedSeats ?? FREE_WORKSPACE_SEATS;
    const inUse = await countWorkspaceMembers(ctx, workspaceId);
    if (inUse > freeSeats) {
      throw new ConvexError(
        `Free tier is capped at ${freeSeats} seats — remove ${inUse - freeSeats} member${inUse - freeSeats === 1 ? "" : "s"} before downgrading.`,
      );
    }
    await ctx.db.patch(existing._id, {
      planKey: "free",
      seatCount: freeSeats,
    });
    return null;
  },
});

// ─── Public actions ────────────────────────────────────────────────

export const startCheckout = action({
  args: {
    workspaceId: v.id("workspaces"),
    planKey: v.string(),
    interval: intervalUnion,
    seats: v.number(),
    successUrl: v.string(),
    cancelUrl: v.string(),
  },
  // `checkoutUrl` is the first invoice's SNAP payment page; successUrl /
  // cancelUrl are unused (SNAP's hosted invoice takes no redirect URLs).
  returns: v.object({ checkoutUrl: v.string() }),
  handler: async (ctx, { workspaceId, planKey, interval, seats }) => {
    // Admin check (throws) + customer / live-subscription state.
    const context = await ctx.runQuery(
      internal.workspaceBilling.getCheckoutContext,
      { workspaceId },
    );
    if (planKey === "free") {
      throw new ConvexError("Free plan does not require checkout");
    }
    // Seat validation — reject non-integer / negative / huge counts
    // rather than passing garbage to SNAP. Review fix #9.
    if (
      !Number.isInteger(seats) ||
      seats < 1 ||
      seats > 500
    ) {
      throw new ConvexError("Seat count must be a whole number between 1 and 500");
    }
    const plan = await ctx.runQuery(
      internal.workspaceBilling.getPlanForAction,
      { planKey },
    );
    if (plan === null) throw new ConvexError(`Unknown plan: ${planKey}`);
    if (plan.isTeamPlan !== true) {
      throw new ConvexError(
        `Plan ${plan.displayName} isn't marked as a team plan — set isTeamPlan:true in /admin/subscriptions to make it available to workspaces.`,
      );
    }
    const basePrice =
      interval === "month" ? plan.priceMonthlyCents : plan.priceYearlyCents;
    const snapPriceId =
      interval === "month"
        ? plan.snapPriceIdMonthly
        : plan.snapPriceIdYearly;
    if (snapPriceId === undefined || snapPriceId.length === 0) {
      throw new ConvexError(
        `Plan ${plan.displayName} has no SNAP ${interval}ly price id configured.`,
      );
    }
    // Per-seat pricing math (review fix #7 + #8):
    //   Total = basePrice + max(0, seats − includedSeats) × perSeat
    // - Allow `basePrice === 0` when a per-seat rate exists (pure
    //   per-seat plans are a legitimate model).
    // - Default `includedSeats` to 0 (NOT `seats`) so a plan that
    //   forgets to set includedSeats bills every seat as extra
    //   instead of silently under-charging.
    const included = plan.includedSeats ?? 0;
    const perSeat =
      interval === "month"
        ? plan.perSeatMonthlyCents
        : plan.perSeatYearlyCents;
    if (seats > included && (perSeat === undefined || perSeat <= 0)) {
      throw new ConvexError(
        `Plan ${plan.displayName} covers ${included} seat${included === 1 ? "" : "s"} and has no per-seat pricing configured — can't sell ${seats}.`,
      );
    }
    const extraSeats = Math.max(0, seats - included);
    const total = (basePrice ?? 0) + extraSeats * (perSeat ?? 0);
    if (total <= 0) {
      throw new ConvexError(
        `Plan ${plan.displayName} has no ${interval}ly price configured for ${seats} seat${seats === 1 ? "" : "s"}.`,
      );
    }
    // SNAP bills the base price as the subscription and extra seats as
    // a per-seat subscription item, mirroring `total` above.
    const seatPriceId =
      interval === "month"
        ? plan.snapSeatPriceIdMonthly
        : plan.snapSeatPriceIdYearly;
    if (extraSeats > 0 && !seatPriceId) {
      throw new ConvexError(
        `Plan ${plan.displayName} has no SNAP ${interval}ly per-seat price id configured.`,
      );
    }
    if (context.hasLiveSubscription) {
      throw new ConvexError(
        "This workspace already has a paid subscription. Cancel it before starting a new one.",
      );
    }
    const provider = getProvider();
    let snapCustomerId = context.snapCustomerId;
    if (snapCustomerId === undefined) {
      snapCustomerId = (
        await provider.createCustomer({
          email: context.email,
          name: context.workspaceName,
          metadata: { workspaceId },
          idempotencyKey: `customer:workspace:${workspaceId}`,
        })
      ).id;
      // Stored right away so a failed subscription call can't orphan it.
      await ctx.runMutation(internal.workspaceBilling.recordCheckout, {
        workspaceId,
        snapCustomerId,
      });
    }
    const created = await provider.createSubscription({
      customerId: snapCustomerId,
      priceId: snapPriceId,
      metadata: {
        workspaceId,
        planKey: plan.key,
        interval,
        seats: String(seats),
      },
      seatItem:
        extraSeats > 0 && seatPriceId
          ? { priceId: seatPriceId, quantity: extraSeats }
          : undefined,
      idempotencyKey: `wsSubscription:${workspaceId}:${plan.key}:${interval}:${seats}:${Math.floor(Date.now() / (60 * 60 * 1000))}`,
    });
    await ctx.runMutation(internal.workspaceBilling.recordCheckout, {
      workspaceId,
      snapCustomerId,
      pending: {
        snapSubscriptionId: created.subscriptionId,
        snapSeatItemId: created.seatItemId,
        planKey: plan.key,
        seatCount: seats,
        interval,
        latestInvoiceId: created.invoiceId,
        latestInvoiceUrl: created.payUrl,
      },
    });
    return { checkoutUrl: created.payUrl };
  },
});

/**
 * Changes the seat count of an active subscription: sets the SNAP seat
 * item to the seats beyond the plan's included ones (adding the item
 * the first time), then raises/lowers the local cap.
 */
export const updateSeats = action({
  args: { workspaceId: v.id("workspaces"), seats: v.number() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, seats }) => {
    await ctx.runQuery(internal.workspaceBilling.assertAdmin, {
      workspaceId,
    });
    if (!Number.isInteger(seats) || seats < 1 || seats > 500) {
      throw new ConvexError("Seat count must be a whole number between 1 and 500");
    }
    const sub = await ctx.runQuery(
      internal.workspaceBilling.getSubForAction,
      { workspaceId },
    );
    if (
      sub === null ||
      !sub.snapSubscriptionId ||
      (sub.status !== "active" && sub.status !== "trialing")
    ) {
      throw new ConvexError("No active paid subscription to change");
    }
    if (seats < sub.seatsInUse) {
      throw new ConvexError(
        `The workspace has ${sub.seatsInUse} members — remove some before dropping to ${seats} seats.`,
      );
    }
    const plan = await ctx.runQuery(
      internal.workspaceBilling.getPlanForAction,
      { planKey: sub.planKey },
    );
    if (plan === null) throw new ConvexError(`Unknown plan: ${sub.planKey}`);
    const extraSeats = Math.max(0, seats - (plan.includedSeats ?? 0));
    let snapSeatItemId = sub.snapSeatItemId;
    if (extraSeats > 0 || snapSeatItemId !== undefined) {
      const seatPriceId =
        sub.interval === "year"
          ? plan.snapSeatPriceIdYearly
          : plan.snapSeatPriceIdMonthly;
      if (snapSeatItemId === undefined && !seatPriceId) {
        throw new ConvexError(
          `Plan ${plan.displayName} has no SNAP per-seat price id configured.`,
        );
      }
      snapSeatItemId = (
        await getProvider().setSeatQuantity(sub.snapSubscriptionId, {
          itemId: snapSeatItemId,
          priceId: seatPriceId,
          quantity: extraSeats,
        })
      ).itemId;
    }
    await ctx.runMutation(internal.workspaceBilling.patchSeats, {
      subscriptionId: sub._id,
      seatCount: seats,
      snapSeatItemId,
    });
    return null;
  },
});

export const cancel = action({
  args: {
    workspaceId: v.id("workspaces"),
    immediate: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, immediate }) => {
    await ctx.runQuery(internal.workspaceBilling.assertAdmin, {
      workspaceId,
    });
    const sub = await ctx.runQuery(
      internal.workspaceBilling.getSubForAction,
      { workspaceId },
    );
    if (sub === null || !sub.snapSubscriptionId) {
      throw new ConvexError("No paid subscription to cancel");
    }
    // Fresh idempotency key per request (see billing.ts cancel).
    await getProvider().cancelSubscription(sub.snapSubscriptionId, {
      atPeriodEnd: !immediate,
    });
    await ctx.runMutation(internal.workspaceBilling.patchCancelIntent, {
      subscriptionId: sub._id,
      cancelAtPeriodEnd: !immediate,
    });
    return null;
  },
});

export const resume = action({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    await ctx.runQuery(internal.workspaceBilling.assertAdmin, {
      workspaceId,
    });
    const sub = await ctx.runQuery(
      internal.workspaceBilling.getSubForAction,
      { workspaceId },
    );
    if (sub === null || !sub.snapSubscriptionId) {
      throw new ConvexError("No subscription to resume");
    }
    await getProvider().resumeSubscription(sub.snapSubscriptionId);
    await ctx.runMutation(internal.workspaceBilling.patchCancelIntent, {
      subscriptionId: sub._id,
      cancelAtPeriodEnd: false,
    });
    return null;
  },
});

export const openPortal = action({
  args: {
    workspaceId: v.id("workspaces"),
    returnUrl: v.string(),
  },
  returns: v.object({ portalUrl: v.string() }),
  handler: async (ctx, { workspaceId, returnUrl }) => {
    await ctx.runQuery(internal.workspaceBilling.assertAdmin, {
      workspaceId,
    });
    const sub = await ctx.runQuery(
      internal.workspaceBilling.getSubForAction,
      { workspaceId },
    );
    if (sub === null || !sub.snapCustomerId) {
      throw new ConvexError(
        "Complete a checkout first to enable the customer portal.",
      );
    }
    const session = await getProvider().createPortalSession({
      customerId: sub.snapCustomerId,
      returnUrl: requireSiteUrl(returnUrl),
      expiresInSeconds: 60 * 60,
    });
    return { portalUrl: session.url };
  },
});

// ─── Internal helpers callable from actions ────────────────────────

/** Wraps `requireWorkspaceRole` in an internalQuery so actions can
 *  invoke it via `runQuery` (cheaper than a full mutation
 *  transaction just to check auth). Returns void on success, throws
 *  on failure. Review fix #32. */
export const assertAdmin = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceRole(ctx, workspaceId, "admin");
    return null;
  },
});

// ─── Shared helpers (also used by workspaces.ts / invitations) ─────

/** Returns the workspace's subscription row or null. */
export async function getWorkspaceSubscription(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
): Promise<Doc<"workspaceSubscriptions"> | null> {
  return await ctx.db
    .query("workspaceSubscriptions")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

/** Counts current members. Used by seat-limit enforcement and by the
 *  billing UI's usage bar. Bounded — a runaway team hitting 200
 *  members already trips the invite path elsewhere. */
export async function countWorkspaceMembers(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
): Promise<number> {
  const members = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .take(500);
  return members.length;
}

/** Effective seat limit for a workspace. Precedence:
 *   1. No sub row → plan.includedSeats (or FREE_WORKSPACE_SEATS)
 *   2. Sub row with status="canceled", or a paid plan whose status
 *      isn't active/trialing (unpaid) → plan.includedSeats
 *      (or FREE_WORKSPACE_SEATS). Prevents the paid seatCount from
 *      lingering between SNAP cancel + the webhook fire, which
 *      would otherwise let admins invite past the eventual cap
 *      during the grace window. Review fix #47.
 *   3. Positive seatCount → use it.
 *   4. Fallback → plan.includedSeats. */
export function computeSeatLimit(
  plan: Doc<"plans"> | null,
  sub: Doc<"workspaceSubscriptions"> | null,
): number {
  if (sub === null) return plan?.includedSeats ?? FREE_WORKSPACE_SEATS;
  // Any SNAP status other than active/trialing (canceled, unpaid
  // checkout, expired checkout) keeps the plan's included seats.
  const unpaid =
    sub.status !== undefined &&
    sub.status !== "active" &&
    sub.status !== "trialing";
  if (unpaid || effectivePlanKey(sub) !== sub.planKey)
    return plan?.includedSeats ?? FREE_WORKSPACE_SEATS;
  if (sub.seatCount > 0) return sub.seatCount;
  return plan?.includedSeats ?? FREE_WORKSPACE_SEATS;
}

/**
 * Throws when the workspace is at its seat cap. Called from the
 * membership insert paths (`workspaces.inviteByEmail`,
 * `workspaceInvitations.accept`) so admins can't over-fill a team.
 * Personal workspaces skip the check — the owner is the only
 * member by definition and the check would just get in the way.
 *
 * Concurrent-invite race: Convex OCC serializes reads that overlap
 * with writes. Two concurrent invites both read the current member
 * set via `countWorkspaceMembers`; if one commits first, the other
 * detects its read set is stale (the new member landed in-range)
 * and Convex retries against the fresh snapshot, where the second
 * caller sees the cap-exceeding state and refuses. No denormalized
 * counter required.
 */
export async function assertSeatAvailable(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
): Promise<void> {
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null || workspace.personal) return;
  const sub = await getWorkspaceSubscription(ctx, workspaceId);
  const planKey = effectivePlanKey(sub);
  const plan = await ctx.db
    .query("plans")
    .withIndex("by_key", (q) => q.eq("key", planKey))
    .unique();
  const limit = computeSeatLimit(plan, sub);
  const inUse = await countWorkspaceMembers(ctx, workspaceId);
  if (inUse >= limit) {
    throw new ConvexError(
      `Seat limit reached (${limit}). Upgrade the workspace plan to invite more members.`,
    );
  }
}
