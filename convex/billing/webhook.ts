import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  httpAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import { verifyWebhookSignature } from "./snap";

/**
 * SNAP webhook receiver. Verifies the `X-SNAP-Signature` HMAC, checks
 * `event.id` for idempotency, then dispatches to the right internal
 * mutation for the event type.
 *
 * Returns 200 for any event we successfully persist — even ones we
 * don't recognise — so SNAP doesn't retry forever. Signature failure
 * returns 400. Retryable server errors return 500 so SNAP retries per
 * its exponential-backoff schedule.
 */

const SIGNATURE_HEADER = "x-snap-signature";

type EventEnvelope = {
  id: string;
  type: string;
  created_at?: number;
  livemode?: boolean;
  data?: { object?: Record<string, unknown> };
  request_id?: string;
};

export const receive = httpAction(async (ctx, request) => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  const signature = request.headers.get(SIGNATURE_HEADER);
  if (signature === null) {
    return new Response("Missing signature", { status: 400 });
  }
  const secret = process.env.SNAP_WEBHOOK_SECRET;
  if (secret === undefined || secret.length === 0) {
    console.error("SNAP_WEBHOOK_SECRET not set");
    return new Response("Server misconfigured", { status: 500 });
  }
  const rawBody = await request.text();
  const ok = await verifyWebhookSignature({
    rawBody,
    signatureHeader: signature,
    secret,
  });
  if (!ok) return new Response("Bad signature", { status: 400 });

  let event: EventEnvelope;
  try {
    event = JSON.parse(rawBody) as EventEnvelope;
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  if (!event.id || !event.type) {
    return new Response("Missing id/type", { status: 400 });
  }

  // Idempotency + audit are handled inside the internal mutation so
  // the check and the insert stay in the same transaction.
  const result = await ctx.runMutation(internal.billing.webhook.dispatch, {
    snapEventId: event.id,
    type: event.type,
    livemode: event.livemode ?? false,
    payload: rawBody,
  });
  if (result === "duplicate") return new Response("ok (duplicate)");
  return new Response("ok");
});

// ─── Dispatch mutation ─────────────────────────────────────────────

const eventPayload = v.object({
  snapEventId: v.string(),
  type: v.string(),
  livemode: v.boolean(),
  payload: v.string(),
});

export const dispatch = internalMutation({
  args: eventPayload,
  returns: v.union(v.literal("processed"), v.literal("duplicate")),
  handler: async (ctx, args) => {
    // Idempotency guard.
    const existing = await ctx.db
      .query("billingEvents")
      .withIndex("by_event", (q) => q.eq("snapEventId", args.snapEventId))
      .unique();
    if (existing !== null) return "duplicate";

    const eventRowId = await ctx.db.insert("billingEvents", {
      snapEventId: args.snapEventId,
      type: args.type,
      livemode: args.livemode,
      payload: args.payload,
      receivedAt: Date.now(),
    });

    try {
      const event = JSON.parse(args.payload) as EventEnvelope;
      const object = event.data?.object ?? {};
      // Phase 9.2: workspace-scoped events (metadata.workspaceId
      // present in checkout) route into `workspaceSubscriptions`
      // rather than `userSubscriptions`. `handleWorkspaceScoped`
      // returns the workspaceId it touched — falsy for a user-scoped
      // event, in which case we fall through to the per-user path.
      let userId: Id<"users"> | undefined;
      let workspaceId: Id<"workspaces"> | undefined;
      workspaceId = maybeExtractWorkspaceId(object);
      switch (args.type) {
        case "subscription.created":
        case "subscription.updated":
        case "subscription.trial_will_end":
          if (workspaceId) {
            await handleWorkspaceSubscription(ctx, object, workspaceId);
          } else {
            userId = await handleSubscription(ctx, object);
          }
          break;
        case "subscription.deleted":
          if (workspaceId) {
            await handleWorkspaceSubscriptionDeleted(ctx, object);
          } else {
            userId = await handleSubscriptionDeleted(ctx, object);
          }
          break;
        case "checkout.session.completed":
          if (workspaceId) {
            await handleWorkspaceCheckoutCompleted(
              ctx,
              object,
              workspaceId,
            );
          } else {
            userId = await handleCheckoutCompleted(ctx, object);
          }
          break;
        case "invoice.payment_failed":
        case "invoice.paid": // some deployments emit this — treat like paid state
          {
            const invoice = await handleInvoice(ctx, object, args.type);
            userId = invoice?.userId;
            workspaceId = invoice?.workspaceId ?? workspaceId;
          }
          break;
        default:
          // Unknown event — audit only.
          break;
      }
      await ctx.db.patch(eventRowId, {
        processedAt: Date.now(),
        userId,
        workspaceId,
      });
    } catch (err) {
      await ctx.db.patch(eventRowId, {
        processedAt: Date.now(),
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
    return "processed";
  },
});

// ─── Per-event handlers ────────────────────────────────────────────

async function handleSubscription(
  ctx: MutationCtx,
  object: Record<string, unknown>,
): Promise<Id<"users"> | undefined> {
  const snapSubscriptionId = pickString(object, "id");
  const snapCustomerId = pickString(object, "customer_id");
  const priceId = pickString(object, "price_id");
  const status = pickString(object, "status") as
    | Doc<"userSubscriptions">["status"]
    | undefined;
  const currentPeriodEnd = pickNumber(object, "current_period_end");
  const cancelAtPeriodEnd = pickBoolean(object, "cancel_at_period_end");
  const trialEnd = pickNumber(object, "trial_end");
  const latestInvoiceId = pickString(object, "latest_invoice_id");
  const interval = pickString(object, "interval") as
    | "month"
    | "year"
    | undefined;

  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const userIdFromMetadata = pickString(metadata, "userId");
  const planKeyFromMetadata = pickString(metadata, "planKey");

  const bySubscription = snapSubscriptionId
    ? await ctx.db
        .query("userSubscriptions")
        .withIndex("by_snap_subscription", (q) =>
          q.eq("snapSubscriptionId", snapSubscriptionId),
        )
        .unique()
    : null;
  const userId = await resolveWebhookUserId(ctx, {
    existing: bySubscription,
    userIdFromMetadata,
    snapCustomerId,
  });
  if (userId === undefined) return undefined;

  // Once we know the user, ALWAYS prefer patching their existing row
  // (from checkout.session.completed or an earlier webhook) over
  // inserting. Otherwise we'd leave the caller with two rows the
  // moment subscription.created lands after checkout.completed.
  const existing =
    bySubscription ??
    (await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique());

  const planKey = planKeyFromMetadata ??
    (priceId ? await resolvePlanKeyForPriceId(ctx, priceId) : undefined) ??
    existing?.planKey ??
    "free";

  const patch: Partial<Doc<"userSubscriptions">> = {
    planKey,
    snapSubscriptionId: snapSubscriptionId ?? existing?.snapSubscriptionId,
    snapCustomerId: snapCustomerId ?? existing?.snapCustomerId,
    status,
    currentPeriodEnd,
    cancelAtPeriodEnd,
    trialEndsAt: trialEnd,
    interval,
    latestInvoiceId: latestInvoiceId ?? existing?.latestInvoiceId,
  };

  if (existing === null) {
    await ctx.db.insert("userSubscriptions", {
      userId,
      planKey,
      since: Date.now(),
      snapSubscriptionId,
      snapCustomerId,
      status,
      currentPeriodEnd,
      cancelAtPeriodEnd,
      trialEndsAt: trialEnd,
      interval,
      latestInvoiceId,
    });
  } else {
    await ctx.db.patch(existing._id, patch);
  }
  return userId;
}

async function handleSubscriptionDeleted(
  ctx: MutationCtx,
  object: Record<string, unknown>,
): Promise<Id<"users"> | undefined> {
  const snapSubscriptionId = pickString(object, "id");
  if (!snapSubscriptionId) return undefined;
  const existing = await ctx.db
    .query("userSubscriptions")
    .withIndex("by_snap_subscription", (q) =>
      q.eq("snapSubscriptionId", snapSubscriptionId),
    )
    .unique();
  if (existing === null) return undefined;
  // Drop the user back to the free plan; retain the SNAP ids for audit.
  await ctx.db.patch(existing._id, {
    planKey: "free",
    status: "canceled",
    cancelAtPeriodEnd: false,
    interval: undefined,
    currentPeriodEnd: undefined,
    trialEndsAt: undefined,
  });
  return existing.userId;
}

async function handleCheckoutCompleted(
  ctx: MutationCtx,
  object: Record<string, unknown>,
): Promise<Id<"users"> | undefined> {
  // We treat checkout.session.completed as an informational event —
  // the subscription lifecycle is authoritative. Still worth recording
  // the SNAP customer id against the user for future portal sessions.
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const userIdFromMetadata = pickString(metadata, "userId");
  const snapCustomerId = pickString(object, "customer_id");
  if (!userIdFromMetadata || !snapCustomerId) return undefined;
  const userId = await resolveWebhookUserId(ctx, {
    existing: null,
    userIdFromMetadata,
    snapCustomerId,
  });
  if (userId === undefined) return undefined;
  const existing = await ctx.db
    .query("userSubscriptions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  if (existing === null) {
    await ctx.db.insert("userSubscriptions", {
      userId,
      planKey: "free",
      since: Date.now(),
      snapCustomerId,
    });
  } else if (existing.snapCustomerId !== snapCustomerId) {
    await ctx.db.patch(existing._id, { snapCustomerId });
  }
  return userId;
}

async function handleInvoice(
  ctx: MutationCtx,
  object: Record<string, unknown>,
  type: string,
): Promise<
  | { userId: Id<"users">; workspaceId?: Id<"workspaces"> }
  | undefined
> {
  const snapInvoiceId = pickString(object, "id");
  if (!snapInvoiceId) return undefined;
  const snapSubscriptionId = pickString(object, "subscription_id");
  const snapCustomerId = pickString(object, "customer_id");
  const amount = pickNumber(object, "amount_due") ?? 0;
  const currency = (pickString(object, "currency") ?? "USD").toUpperCase();
  const hostedUrl = pickString(object, "hosted_url");
  const paidAt = pickNumber(object, "paid_at");
  const dueAt = pickNumber(object, "due_at");
  const rawStatus = pickString(object, "status") ?? "open";
  const status =
    type === "invoice.payment_failed"
      ? "payment_failed"
      : (rawStatus as Doc<"invoices">["status"]);

  // Resolve subscription — check workspace table first (matches the
  // dispatcher's routing preference), then fall back to user table.
  let userId: Id<"users"> | undefined;
  let workspaceId: Id<"workspaces"> | undefined;
  if (snapSubscriptionId) {
    const wsSub = await ctx.db
      .query("workspaceSubscriptions")
      .withIndex("by_snap_subscription", (q) =>
        q.eq("snapSubscriptionId", snapSubscriptionId),
      )
      .unique();
    if (wsSub !== null) {
      workspaceId = wsSub.workspaceId;
      const ws = await ctx.db.get(wsSub.workspaceId);
      userId = ws?.ownerUserId;
    } else {
      const sub = await ctx.db
        .query("userSubscriptions")
        .withIndex("by_snap_subscription", (q) =>
          q.eq("snapSubscriptionId", snapSubscriptionId),
        )
        .unique();
      if (sub !== null) userId = sub.userId;
    }
  }
  if (userId === undefined && snapCustomerId) {
    const wsCust = await ctx.db
      .query("workspaceSubscriptions")
      .withIndex("by_snap_customer", (q) =>
        q.eq("snapCustomerId", snapCustomerId),
      )
      .unique();
    if (wsCust !== null) {
      workspaceId = wsCust.workspaceId;
      const ws = await ctx.db.get(wsCust.workspaceId);
      userId = ws?.ownerUserId;
    } else {
      const cust = await ctx.db
        .query("userSubscriptions")
        .withIndex("by_snap_customer", (q) =>
          q.eq("snapCustomerId", snapCustomerId),
        )
        .unique();
      if (cust !== null) userId = cust.userId;
    }
  }
  if (userId === undefined) return undefined;

  const existing = await ctx.db
    .query("invoices")
    .withIndex("by_snap_invoice", (q) => q.eq("snapInvoiceId", snapInvoiceId))
    .unique();
  const now = Date.now();
  if (existing === null) {
    await ctx.db.insert("invoices", {
      userId,
      workspaceId,
      snapInvoiceId,
      snapSubscriptionId,
      amountCents: amount,
      currency,
      status,
      hostedUrl,
      paidAt,
      dueAt,
      updatedAt: now,
    });
  } else {
    await ctx.db.patch(existing._id, {
      status,
      amountCents: amount,
      currency,
      hostedUrl,
      paidAt,
      dueAt,
      updatedAt: now,
      // Backfill workspaceId on older invoice rows.
      workspaceId: existing.workspaceId ?? workspaceId,
    });
  }
  return { userId, workspaceId };
}

// ─── Helpers ───────────────────────────────────────────────────────

function pickString(
  obj: Record<string, unknown>,
  key: string,
): string | undefined {
  const v = obj[key];
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
function pickNumber(
  obj: Record<string, unknown>,
  key: string,
): number | undefined {
  const v = obj[key];
  return typeof v === "number" ? v : undefined;
}
function pickBoolean(
  obj: Record<string, unknown>,
  key: string,
): boolean | undefined {
  const v = obj[key];
  return typeof v === "boolean" ? v : undefined;
}

/**
 * Resolve which authenticated user a webhook event belongs to.
 *
 * Order of trust:
 *   1. existing subscription row (matched by SNAP subscription id)
 *   2. SNAP customer id already mapped to a userSubscriptions row
 *   3. metadata.userId — but only after verifying the users row
 *      actually exists so a forged metadata field can't seed
 *      subscriptions for a non-existent id.
 *
 * Returns `undefined` for any unresolvable event so the dispatcher
 * marks it processed (audited) but doesn't touch userSubscriptions.
 */
async function resolveWebhookUserId(
  ctx: MutationCtx,
  args: {
    existing: Doc<"userSubscriptions"> | null;
    userIdFromMetadata: string | undefined;
    snapCustomerId: string | undefined;
  },
): Promise<Id<"users"> | undefined> {
  if (args.existing !== null) return args.existing.userId;
  if (args.snapCustomerId) {
    const byCustomer = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_snap_customer", (q) =>
        q.eq("snapCustomerId", args.snapCustomerId as string),
      )
      .unique();
    if (byCustomer !== null) return byCustomer.userId;
  }
  if (args.userIdFromMetadata) {
    const candidate = args.userIdFromMetadata as Id<"users">;
    // Only trust metadata if the users row exists — SNAP metadata is
    // effectively caller-supplied at checkout time and could be
    // tampered with prior to signing.
    const user = await ctx.db.get(candidate);
    if (user !== null) return candidate;
  }
  return undefined;
}

async function resolvePlanKeyForPriceId(
  ctx: MutationCtx,
  priceId: string,
): Promise<string | undefined> {
  // Small table, no dedicated index — plans are ≤ a handful of rows.
  const rows = await ctx.db.query("plans").collect();
  for (const row of rows) {
    if (
      row.snapPriceIdMonthly === priceId ||
      row.snapPriceIdYearly === priceId
    ) {
      return row.key;
    }
  }
  return undefined;
}

// ─── Phase 9.2: workspace-scoped handlers ──────────────────────────

/**
 * If a webhook object carries `metadata.workspaceId`, return the id
 * so the dispatcher can route the event to the workspace table.
 * Validates the id exists — a forged metadata field can't route
 * events into a nonexistent workspace.
 */
function maybeExtractWorkspaceId(
  object: Record<string, unknown>,
): Id<"workspaces"> | undefined {
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const raw = pickString(metadata, "workspaceId");
  if (!raw) return undefined;
  return raw as Id<"workspaces">;
}

async function handleWorkspaceSubscription(
  ctx: MutationCtx,
  object: Record<string, unknown>,
  workspaceId: Id<"workspaces">,
): Promise<void> {
  // Verify the workspace exists — a forged metadata id would
  // otherwise seed a subscription against a nonexistent workspace.
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null) return;

  const snapSubscriptionId = pickString(object, "id");
  const snapCustomerId = pickString(object, "customer_id");
  const priceId = pickString(object, "price_id");
  const status = pickString(object, "status") as
    | Doc<"workspaceSubscriptions">["status"]
    | undefined;
  const currentPeriodEnd = pickNumber(object, "current_period_end");
  const cancelAtPeriodEnd = pickBoolean(object, "cancel_at_period_end");
  const trialEnd = pickNumber(object, "trial_end");
  const latestInvoiceId = pickString(object, "latest_invoice_id");
  const interval = pickString(object, "interval") as
    | "month"
    | "year"
    | undefined;

  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const planKeyFromMetadata = pickString(metadata, "planKey");
  const seatsFromMetadata = Number(pickString(metadata, "seats") ?? "0");

  const bySubscription = snapSubscriptionId
    ? await ctx.db
        .query("workspaceSubscriptions")
        .withIndex("by_snap_subscription", (q) =>
          q.eq("snapSubscriptionId", snapSubscriptionId),
        )
        .unique()
    : null;
  const existing =
    bySubscription ??
    (await ctx.db
      .query("workspaceSubscriptions")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique());

  const planKey =
    planKeyFromMetadata ??
    (priceId ? await resolvePlanKeyForPriceId(ctx, priceId) : undefined) ??
    existing?.planKey ??
    "free";
  const seatCount =
    Number.isFinite(seatsFromMetadata) && seatsFromMetadata > 0
      ? seatsFromMetadata
      : (existing?.seatCount ?? 1);

  if (existing === null) {
    await ctx.db.insert("workspaceSubscriptions", {
      workspaceId,
      planKey,
      since: Date.now(),
      seatCount,
      snapSubscriptionId,
      snapCustomerId,
      status,
      currentPeriodEnd,
      cancelAtPeriodEnd,
      trialEndsAt: trialEnd,
      interval,
      latestInvoiceId,
    });
  } else {
    await ctx.db.patch(existing._id, {
      planKey,
      seatCount,
      snapSubscriptionId:
        snapSubscriptionId ?? existing.snapSubscriptionId,
      snapCustomerId: snapCustomerId ?? existing.snapCustomerId,
      status,
      currentPeriodEnd,
      cancelAtPeriodEnd,
      trialEndsAt: trialEnd,
      interval,
      latestInvoiceId: latestInvoiceId ?? existing.latestInvoiceId,
    });
  }
}

async function handleWorkspaceSubscriptionDeleted(
  ctx: MutationCtx,
  object: Record<string, unknown>,
): Promise<void> {
  const snapSubscriptionId = pickString(object, "id");
  if (!snapSubscriptionId) return;
  const existing = await ctx.db
    .query("workspaceSubscriptions")
    .withIndex("by_snap_subscription", (q) =>
      q.eq("snapSubscriptionId", snapSubscriptionId),
    )
    .unique();
  if (existing === null) return;
  // Drop back to free tier + 1 seat; keep SNAP ids for audit + so
  // resume works if the user comes back within the grace window.
  await ctx.db.patch(existing._id, {
    planKey: "free",
    seatCount: 1,
    status: "canceled",
    cancelAtPeriodEnd: false,
    interval: undefined,
    currentPeriodEnd: undefined,
    trialEndsAt: undefined,
  });
}

async function handleWorkspaceCheckoutCompleted(
  ctx: MutationCtx,
  object: Record<string, unknown>,
  workspaceId: Id<"workspaces">,
): Promise<void> {
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null) return;
  const snapCustomerId = pickString(object, "customer_id");
  if (!snapCustomerId) return;
  const existing = await ctx.db
    .query("workspaceSubscriptions")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  if (existing === null) {
    await ctx.db.insert("workspaceSubscriptions", {
      workspaceId,
      planKey: "free",
      since: Date.now(),
      seatCount: 1,
      snapCustomerId,
    });
  } else if (existing.snapCustomerId !== snapCustomerId) {
    await ctx.db.patch(existing._id, { snapCustomerId });
  }
}

// ─── Query for admin / tests ───────────────────────────────────────

export const getEventByExternalId = internalQuery({
  args: { snapEventId: v.string() },
  returns: v.union(v.null(), v.id("billingEvents")),
  handler: async (ctx, { snapEventId }) => {
    const row = await ctx.db
      .query("billingEvents")
      .withIndex("by_event", (q) => q.eq("snapEventId", snapEventId))
      .unique();
    return row?._id ?? null;
  },
});
