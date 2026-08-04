import { v } from "convex/values";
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
import {
  cancelSubscription,
  createCheckoutSession,
  createPortalSession,
  resumeSubscription,
} from "./billing/snap";
import { requireWorkspaceRole } from "./workspaces";

/**
 * Team-plan billing for workspaces. Mirrors `convex/billing.ts` but
 * every mutation/action is admin-scoped to a specific workspaceId and
 * the row lives in `workspaceSubscriptions` instead of
 * `userSubscriptions`.
 *
 * Seat model: a workspace's paid `seatCount` is the ceiling on how
 * many members it can carry. `getSeatUsage` returns the live count of
 * `workspaceMembers` rows so the invite path (in `workspaces.ts` and
 * `workspaceInvitations.ts`) can refuse once the cap is hit. Free /
 * unsubscribed workspaces are treated as 1-seat capped by convention
 * so the invite flow always has a definite budget to check against.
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

// Free workspaces (no row in workspaceSubscriptions) get this many
// seats implicitly. Set generously so a fresh team can start
// collaborating immediately; upgrading to a team plan only becomes
// necessary once a workspace grows past a small group. Overridable
// per-plan via `plans.free.includedSeats` — this constant is only
// the fallback when the plans table doesn't specify.
const FREE_WORKSPACE_SEATS = 5;

// ─── Queries ───────────────────────────────────────────────────────

export const forWorkspace = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.union(
    v.null(),
    v.object({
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
  ),
  handler: async (ctx, { workspaceId }) => {
    // Viewers + editors can see the plan + seat usage (drives the
    // seat-limit banner in Members). Only admins can act on it.
    const { membership } = await requireWorkspaceRole(
      ctx,
      workspaceId,
      "viewer",
    );
    const sub = await getWorkspaceSubscription(ctx, workspaceId);
    const planKey = sub?.planKey ?? "free";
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
      snapSubscriptionId: sub?.snapSubscriptionId,
      hasSnapCustomer: Boolean(sub?.snapCustomerId),
      latestInvoiceUrl: sub?.latestInvoiceUrl,
      isAdmin: membership.role === "admin",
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
    const rows = await ctx.db.query("plans").collect();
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
      planKey: v.string(),
      seatCount: v.number(),
    }),
  ),
  handler: async (ctx, { workspaceId }) => {
    const sub = await getWorkspaceSubscription(ctx, workspaceId);
    if (sub === null) return null;
    return {
      _id: sub._id,
      snapSubscriptionId: sub.snapSubscriptionId,
      snapCustomerId: sub.snapCustomerId,
      planKey: sub.planKey,
      seatCount: sub.seatCount,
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
      includedSeats: v.optional(v.number()),
      perSeatMonthlyCents: v.optional(v.number()),
      perSeatYearlyCents: v.optional(v.number()),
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
 * Downgrade a workspace to the free tier without hitting SNAP. Only
 * works when no live SNAP subscription is attached — otherwise the
 * caller must go through `cancel` first, and the webhook then
 * demotes the row when SNAP acknowledges the cancellation.
 */
export const switchToFree = mutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceRole(ctx, workspaceId, "admin");
    const existing = await getWorkspaceSubscription(ctx, workspaceId);
    if (existing === null) return null;
    if (existing.planKey !== "free" && existing.snapSubscriptionId === undefined) {
      await ctx.db.patch(existing._id, {
        planKey: "free",
        seatCount: FREE_WORKSPACE_SEATS,
      });
    }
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
  returns: v.object({
    checkoutUrl: v.string(),
    sessionId: v.string(),
  }),
  handler: async (
    ctx,
    { workspaceId, planKey, interval, seats, successUrl, cancelUrl },
  ) => {
    // requireWorkspaceRole runs inside the action's implicit query
    // context — no need to re-fetch auth from getAuthUserId.
    await ctx.runMutation(internal.workspaceBilling.assertAdmin, {
      workspaceId,
    });
    if (planKey === "free") {
      throw new Error("Free plan does not require checkout");
    }
    if (seats < 1) throw new Error("Seat count must be at least 1");
    const plan = await ctx.runQuery(
      internal.workspaceBilling.getPlanForAction,
      { planKey },
    );
    if (plan === null) throw new Error(`Unknown plan: ${planKey}`);
    if (plan.isTeamPlan !== true) {
      throw new Error(
        `Plan ${plan.displayName} isn't marked as a team plan — set isTeamPlan:true in /admin/subscriptions to make it available to workspaces.`,
      );
    }
    const basePrice =
      interval === "month" ? plan.priceMonthlyCents : plan.priceYearlyCents;
    const snapPriceId =
      interval === "month"
        ? plan.snapPriceIdMonthly
        : plan.snapPriceIdYearly;
    if (basePrice === undefined || basePrice <= 0) {
      throw new Error(
        `Plan ${plan.displayName} has no ${interval}ly price configured.`,
      );
    }
    if (snapPriceId === undefined || snapPriceId.length === 0) {
      throw new Error(
        `Plan ${plan.displayName} has no SNAP ${interval}ly price id configured.`,
      );
    }
    // Total = base + (extra seats × per-seat rate). Extra seats are
    // any beyond the plan's included headcount. Refuse if the caller
    // asked for more seats than the base covers AND there's no
    // per-seat surcharge configured (avoids charging the base price
    // and silently over-selling seats).
    const included = plan.includedSeats ?? seats;
    const perSeat =
      interval === "month"
        ? plan.perSeatMonthlyCents
        : plan.perSeatYearlyCents;
    if (seats > included && (perSeat === undefined || perSeat <= 0)) {
      throw new Error(
        `Plan ${plan.displayName} covers ${included} seat${included === 1 ? "" : "s"} and has no per-seat pricing configured — can't sell ${seats}.`,
      );
    }
    const extraSeats = Math.max(0, seats - included);
    const total = basePrice + extraSeats * (perSeat ?? 0);
    const session = await createCheckoutSession({
      amountCents: total,
      successUrl,
      cancelUrl,
      metadata: {
        workspaceId,
        planKey: plan.key,
        interval,
        seats: String(seats),
      },
      idempotencyKey: `wsCheckout:${workspaceId}:${plan.key}:${interval}:${seats}:${Math.floor(Date.now() / (60 * 60 * 1000))}`,
    });
    return { checkoutUrl: session.url, sessionId: session.id };
  },
});

export const cancel = action({
  args: {
    workspaceId: v.id("workspaces"),
    immediate: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, immediate }) => {
    await ctx.runMutation(internal.workspaceBilling.assertAdmin, {
      workspaceId,
    });
    const sub = await ctx.runQuery(
      internal.workspaceBilling.getSubForAction,
      { workspaceId },
    );
    if (sub === null || !sub.snapSubscriptionId) {
      throw new Error("No paid subscription to cancel");
    }
    await cancelSubscription(sub.snapSubscriptionId, {
      atPeriodEnd: !immediate,
      idempotencyKey: `wsCancel:${sub.snapSubscriptionId}:${immediate ? "now" : "period"}`,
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
    await ctx.runMutation(internal.workspaceBilling.assertAdmin, {
      workspaceId,
    });
    const sub = await ctx.runQuery(
      internal.workspaceBilling.getSubForAction,
      { workspaceId },
    );
    if (sub === null || !sub.snapSubscriptionId) {
      throw new Error("No subscription to resume");
    }
    await resumeSubscription(sub.snapSubscriptionId, {
      idempotencyKey: `wsResume:${sub.snapSubscriptionId}`,
    });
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
    await ctx.runMutation(internal.workspaceBilling.assertAdmin, {
      workspaceId,
    });
    const sub = await ctx.runQuery(
      internal.workspaceBilling.getSubForAction,
      { workspaceId },
    );
    if (sub === null || !sub.snapCustomerId) {
      throw new Error(
        "Complete a checkout first to enable the customer portal.",
      );
    }
    const session = await createPortalSession({
      customerId: sub.snapCustomerId,
      returnUrl,
      expiresInSeconds: 60 * 60,
    });
    return { portalUrl: session.url };
  },
});

// ─── Internal helpers callable from actions ────────────────────────

/** Wraps `requireWorkspaceRole` in a mutation shell so actions can
 *  invoke it via `runMutation` (actions can't call query auth
 *  helpers directly). Returns void on success, throws on failure. */
export const assertAdmin = internalMutation({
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

/** Effective seat limit for a workspace. Free workspaces get the
 *  plan's `includedSeats` if the free plan row is configured,
 *  otherwise the hardcoded constant. Team-plan workspaces get
 *  whatever `seatCount` the subscription bought (falling back to
 *  `plan.includedSeats` if seatCount is somehow 0). */
export function computeSeatLimit(
  plan: Doc<"plans"> | null,
  sub: Doc<"workspaceSubscriptions"> | null,
): number {
  if (sub === null) return plan?.includedSeats ?? FREE_WORKSPACE_SEATS;
  if (sub.seatCount > 0) return sub.seatCount;
  return plan?.includedSeats ?? FREE_WORKSPACE_SEATS;
}

/**
 * Throws when the workspace is at its seat cap. Called from the
 * membership insert paths (`workspaces.inviteByEmail`,
 * `workspaceInvitations.accept`) so admins can't over-fill a team.
 * Personal workspaces skip the check — the owner is the only
 * member by definition and the check would just get in the way.
 */
export async function assertSeatAvailable(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
): Promise<void> {
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null || workspace.personal) return;
  const sub = await getWorkspaceSubscription(ctx, workspaceId);
  const planKey = sub?.planKey ?? "free";
  const plan = await ctx.db
    .query("plans")
    .withIndex("by_key", (q) => q.eq("key", planKey))
    .unique();
  const limit = computeSeatLimit(plan, sub);
  const inUse = await countWorkspaceMembers(ctx, workspaceId);
  if (inUse >= limit) {
    throw new Error(
      `Seat limit reached (${limit}). Upgrade the workspace plan to invite more members.`,
    );
  }
}
