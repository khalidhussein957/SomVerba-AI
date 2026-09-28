import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  httpAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import { failCreditOrder, fulfilCreditOrder } from "../credits";
import { getProvider, type WebhookEvent, WebhookError } from "./provider";

/**
 * Payment webhook receiver. The provider authenticates the request
 * (SNAP: `X-SNAP-Signature` HMAC), then `dispatch` checks `event.id`
 * for idempotency and routes on the event type.
 *
 * Returns 200 for any event we successfully persist — even ones we
 * don't recognise — so SNAP doesn't retry forever. Signature failure
 * returns 400. Retryable server errors return 500 so SNAP retries per
 * its exponential-backoff schedule.
 */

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
  const rawBody = await request.text();
  let event: WebhookEvent;
  try {
    event = await getProvider().verifyWebhook(rawBody, request.headers);
  } catch (err) {
    if (err instanceof WebhookError) {
      return new Response(err.message, { status: err.status });
    }
    throw err;
  }

  // Idempotency + audit are handled inside the internal mutation so
  // the check and the insert stay in the same transaction.
  const args = {
    snapEventId: event.id,
    type: event.type,
    livemode: event.livemode,
    payload: rawBody,
  };
  try {
    const result = await ctx.runMutation(
      internal.billing.webhook.dispatch,
      args,
    );
    if (result === "duplicate") return new Response("ok (duplicate)");
    return new Response("ok");
  } catch (err) {
    // dispatch rolled back entirely; record the failure in its own
    // transaction so it survives, then 500 so SNAP retries.
    await ctx.runMutation(internal.billing.webhook.recordError, {
      ...args,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    return new Response("Processing failed", { status: 500 });
  }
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
    // Idempotency guard. A row carrying `errorMessage` is a failed
    // earlier attempt (see recordError) — reprocess it on SNAP's retry.
    const existing = await ctx.db
      .query("billingEvents")
      .withIndex("by_event", (q) => q.eq("snapEventId", args.snapEventId))
      .unique();
    if (existing !== null && existing.errorMessage === undefined) {
      return "duplicate";
    }

    const eventRowId =
      existing?._id ??
      (await ctx.db.insert("billingEvents", {
        snapEventId: args.snapEventId,
        type: args.type,
        livemode: args.livemode,
        payload: args.payload,
        receivedAt: Date.now(),
      }));

    // Any throw below rolls back the whole mutation (including the
    // insert above); `receive` then persists the error via recordError.
    const event = JSON.parse(args.payload) as EventEnvelope;
    const eventCreatedAt = event.created_at;
    const object = event.data?.object ?? {};
    // Phase 9.2: workspace-scoped events (metadata.workspaceId
    // present in checkout) route into `workspaceSubscriptions`
    // rather than `userSubscriptions`. `handleWorkspaceScoped`
    // returns the workspaceId it touched — falsy for a user-scoped
    // event, in which case we fall through to the per-user path.
    let userId: Id<"users"> | undefined;
    let workspaceId: Id<"workspaces"> | undefined;
    // normalizeId here (not on the raw string cast) so a forged
    // metadata field with a malformed id no-ops instead of
    // throwing an "Invalid ID" from `.get()` and turning the
    // webhook into a 500-retry loop.
    workspaceId = await maybeExtractWorkspaceId(ctx, object);
    const metadata = (object.metadata ?? {}) as Record<string, unknown>;
    const isCreditPack = metadata.kind === "credit_pack";
    const creditPayment = (paymentKey: string, checkoutId?: string) => ({
      metadata,
      paymentId: pickString(object, paymentKey),
      checkoutId,
      amountCents: pickNumber(object, "amount"),
      currency: pickString(object, "currency"),
    });
    switch (args.type) {
      // Credit packs (credits.buyPack) fulfil the paymentOrders row the
      // metadata names. The payment should carry the session's metadata;
      // checkout.session.completed (which names the payment in
      // `transaction_id`) is handled too in case it doesn't. The order's
      // status makes the grant happen once.
      case "payment.succeeded":
        if (isCreditPack) {
          userId = await fulfilCreditOrder(ctx, creditPayment("id"));
        }
        break;
      case "payment.failed":
        if (isCreditPack) {
          userId = await failCreditOrder(ctx, creditPayment("id"));
        }
        break;
      case "subscription.created":
      case "subscription.updated":
      case "subscription.trial_will_end":
        if (workspaceId) {
          await handleWorkspaceSubscription(
            ctx,
            object,
            workspaceId,
            eventCreatedAt,
          );
        } else {
          userId = await handleSubscription(ctx, object, eventCreatedAt);
        }
        break;
      case "subscription.deleted":
        if (workspaceId) {
          await handleWorkspaceSubscriptionDeleted(
            ctx,
            object,
            eventCreatedAt,
          );
        } else {
          userId = await handleSubscriptionDeleted(
            ctx,
            object,
            eventCreatedAt,
          );
        }
        break;
      case "checkout.session.completed":
        // Credit packs only (subscriptions start via /v1/subscriptions).
        if (isCreditPack) {
          userId = await fulfilCreditOrder(
            ctx,
            creditPayment("transaction_id", pickString(object, "id")),
          );
        }
        break;
      case "invoice.payment_failed":
      case "invoice.paid":
        {
          const invoice = await handleInvoice(
            ctx,
            object,
            args.type,
            eventCreatedAt,
          );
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
      errorMessage: undefined,
    });
    return "processed";
  },
});

/** Persists a dispatch failure (dispatch itself rolled back). */
export const recordError = internalMutation({
  args: eventPayload.extend({ errorMessage: v.string() }),
  returns: v.null(),
  handler: async (ctx, { errorMessage, ...event }) => {
    const existing = await ctx.db
      .query("billingEvents")
      .withIndex("by_event", (q) => q.eq("snapEventId", event.snapEventId))
      .unique();
    if (existing === null) {
      await ctx.db.insert("billingEvents", {
        ...event,
        receivedAt: Date.now(),
        processedAt: Date.now(),
        errorMessage,
      });
    } else {
      await ctx.db.patch(existing._id, {
        processedAt: Date.now(),
        errorMessage,
      });
    }
    return null;
  },
});

// ─── Per-event handlers ────────────────────────────────────────────

async function handleSubscription(
  ctx: MutationCtx,
  object: Record<string, unknown>,
  eventCreatedAt: number | undefined,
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
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const interval = pickInterval(object, metadata);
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
  // (from startCheckout or an earlier webhook) over inserting, so the
  // caller never ends up with two rows.
  const existing =
    bySubscription ??
    (await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique());

  if (isStaleEvent(existing, eventCreatedAt)) return userId;
  if (isForeignUnpaidEvent(existing, snapSubscriptionId, status)) return userId;

  const planKey = paidOnlyIfEntitled(
    status ?? existing?.status,
    planKeyFromMetadata ??
      (priceId ? await resolvePlanKeyForPriceId(ctx, priceId) : undefined) ??
      existing?.planKey ??
      "free",
  );

  if (existing === null) {
    await ctx.db.insert("userSubscriptions", {
      userId,
      planKey,
      since: Date.now(),
      lastEventAt: eventCreatedAt,
      snapSubscriptionId,
      snapCustomerId,
      status,
      currentPeriodEnd,
      cancelAtPeriodEnd,
      trialEndsAt: trialEnd,
      interval,
      latestInvoiceId,
    });
    return userId;
  }
  // Only include fields the webhook actually carried. Undefined values
  // otherwise stomp existing state — e.g., a subscription.updated that
  // omits `cancel_at_period_end` would clear a scheduled cancellation
  // set by an earlier event. Review fix #13 (also applies to the
  // user path).
  const patch: Partial<Doc<"userSubscriptions">> = { planKey };
  if (eventCreatedAt !== undefined) patch.lastEventAt = eventCreatedAt;
  if (snapSubscriptionId !== undefined)
    patch.snapSubscriptionId = snapSubscriptionId;
  if (snapCustomerId !== undefined) patch.snapCustomerId = snapCustomerId;
  if (status !== undefined) patch.status = status;
  if (currentPeriodEnd !== undefined) patch.currentPeriodEnd = currentPeriodEnd;
  if (cancelAtPeriodEnd !== undefined)
    patch.cancelAtPeriodEnd = cancelAtPeriodEnd;
  if (trialEnd !== undefined) patch.trialEndsAt = trialEnd;
  if (interval !== undefined) patch.interval = interval;
  if (latestInvoiceId !== undefined) patch.latestInvoiceId = latestInvoiceId;
  await ctx.db.patch(existing._id, patch);
  return userId;
}

async function handleSubscriptionDeleted(
  ctx: MutationCtx,
  object: Record<string, unknown>,
  eventCreatedAt: number | undefined,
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
    lastEventAt: newerOf(existing.lastEventAt, eventCreatedAt),
  });
  return existing.userId;
}

async function handleInvoice(
  ctx: MutationCtx,
  object: Record<string, unknown>,
  type: string,
  eventCreatedAt: number | undefined,
): Promise<
  | {
      userId?: Id<"users">;
      workspaceId?: Id<"workspaces">;
    }
  | undefined
> {
  const snapInvoiceId = pickString(object, "id");
  if (!snapInvoiceId) return undefined;
  const snapSubscriptionId = pickString(object, "subscription_id");
  const snapCustomerId = pickString(object, "customer_id");
  const amount = pickNumber(object, "amount_due") ?? 0;
  const currency = (pickString(object, "currency") ?? "USD").toUpperCase();
  const hostedUrl = pickString(object, "hosted_invoice_url");
  const paidAt = pickNumber(object, "paid_at");
  const dueAt = pickNumber(object, "due_at");
  const rawStatus = pickString(object, "status") ?? "open";
  const status =
    type === "invoice.payment_failed"
      ? "payment_failed"
      : (rawStatus as Doc<"invoices">["status"]);

  if (type === "invoice.paid" && snapSubscriptionId) {
    await activateOnPaidInvoice(ctx, snapSubscriptionId, eventCreatedAt);
  }

  // Attribution rules (Phase 9.2 review fixes #3/#4):
  //   - Require `snap_subscription_id` for confident routing —
  //     `snap_customer_id` alone can collide across a user's
  //     personal + workspace subs (same billing email), causing
  //     invoices to land under the wrong owner.
  //   - Workspace invoices leave `userId` unset — attributing to
  //     `workspace.ownerUserId` would leak them into the owner's
  //     personal /dashboard/subscription invoice tab and get sticky
  //     under ownership transfer.
  //   - Metadata `workspaceId` on the payload wins over any
  //     `snap_customer_id`-based lookup so a forged customer id
  //     can't override intent set at checkout.
  let userId: Id<"users"> | undefined;
  let workspaceId: Id<"workspaces"> | undefined;

  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  workspaceId = await maybeExtractWorkspaceId(ctx, object);

  if (workspaceId === undefined && snapSubscriptionId) {
    // No metadata hint — resolve strictly by subscription id.
    const wsSub = await ctx.db
      .query("workspaceSubscriptions")
      .withIndex("by_snap_subscription", (q) =>
        q.eq("snapSubscriptionId", snapSubscriptionId),
      )
      .unique();
    if (wsSub !== null) {
      workspaceId = wsSub.workspaceId;
    } else {
      const sub = await ctx.db
        .query("userSubscriptions")
        .withIndex("by_snap_subscription", (q) =>
          q.eq("snapSubscriptionId", snapSubscriptionId),
        )
        .unique();
      if (sub !== null) userId = sub.userId;
    }
  } else if (workspaceId === undefined) {
    // No subscription id AND no workspace metadata — fall back to
    // metadata.userId for user-scoped events only. A `snap_customer_id`-
    // only lookup is deliberately NOT used here; per #3/#4, ambiguity
    // must fail-closed rather than route to the wrong tenant.
    userId = await resolveWebhookUserId(ctx, {
      existing: null,
      userIdFromMetadata: pickString(metadata, "userId"),
      snapCustomerId: undefined,
    });
  }

  if (workspaceId === undefined && userId === undefined) return undefined;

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
      // Backfill workspaceId on older invoice rows; don't overwrite
      // an existing attribution.
      workspaceId: existing.workspaceId ?? workspaceId,
    });
  }
  return { userId, workspaceId };
}

/**
 * Paying a checkout's first invoice activates the `incomplete`
 * subscription; its planKey / seatCount were written at checkout.
 * (A recovered `past_due` one reactivates via subscription.updated,
 * which carries the plan in metadata.)
 */
async function activateOnPaidInvoice(
  ctx: MutationCtx,
  snapSubscriptionId: string,
  eventCreatedAt: number | undefined,
): Promise<void> {
  const row =
    (await ctx.db
      .query("workspaceSubscriptions")
      .withIndex("by_snap_subscription", (q) =>
        q.eq("snapSubscriptionId", snapSubscriptionId),
      )
      .unique()) ??
    (await ctx.db
      .query("userSubscriptions")
      .withIndex("by_snap_subscription", (q) =>
        q.eq("snapSubscriptionId", snapSubscriptionId),
      )
      .unique());
  if (row === null) return;
  if (row.status !== "incomplete") return;
  await ctx.db.patch(row._id, {
    status: "active",
    lastEventAt: newerOf(row.lastEventAt, eventCreatedAt),
  });
}

/**
 * The row is bound to a different SNAP subscription (e.g. an abandoned
 * earlier checkout expiring after a new one started). Only an
 * entitling status may take the row over.
 */
function isForeignUnpaidEvent(
  existing: { snapSubscriptionId?: string } | null,
  snapSubscriptionId: string | undefined,
  status: string | undefined,
): boolean {
  return (
    existing?.snapSubscriptionId !== undefined &&
    snapSubscriptionId !== undefined &&
    existing.snapSubscriptionId !== snapSubscriptionId &&
    status !== "active" &&
    status !== "trialing"
  );
}

// ─── Helpers ───────────────────────────────────────────────────────

/**
 * SNAP doesn't guarantee delivery order. Skip a subscription event
 * older than the newest one already applied to the row, so a late
 * `subscription.updated` can't resurrect a row after `.deleted`. Ties
 * against a canceled row are also skipped (deleted is terminal).
 */
function isStaleEvent(
  existing: { lastEventAt?: number; status?: string } | null,
  eventCreatedAt: number | undefined,
): boolean {
  if (existing === null || eventCreatedAt === undefined) return false;
  if (existing.lastEventAt === undefined) return false;
  return (
    eventCreatedAt < existing.lastEventAt ||
    (eventCreatedAt === existing.lastEventAt && existing.status === "canceled")
  );
}

function newerOf(
  a: number | undefined,
  b: number | undefined,
): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

/**
 * Only a paid-up (active / trialing) subscription keeps a paid planKey.
 * `incomplete` (checkout awaiting its first invoice) keeps it too, so
 * `invoice.paid` knows what to activate; `effectivePlanKey` still
 * treats it as free until then.
 */
function paidOnlyIfEntitled(
  status: Doc<"userSubscriptions">["status"],
  planKey: string,
): string {
  return status === "active" ||
    status === "trialing" ||
    status === "incomplete"
    ? planKey
    : "free";
}

function pickString(
  obj: Record<string, unknown>,
  key: string,
): string | undefined {
  const v = obj[key];
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
/** SNAP subscriptions carry no interval; checkout puts it in metadata. */
function pickInterval(
  object: Record<string, unknown>,
  metadata: Record<string, unknown>,
): "month" | "year" | undefined {
  const v = pickString(object, "interval") ?? pickString(metadata, "interval");
  return v === "month" || v === "year" ? v : undefined;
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
    // normalizeId first — a malformed metadata string would throw at
    // the `.get()` call and turn a signed webhook into a 500-retry
    // loop. Then verify the row exists so a well-formed-but-
    // nonexistent id can't route events into thin air.
    const candidate = ctx.db.normalizeId("users", args.userIdFromMetadata);
    if (candidate === null) return undefined;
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
 *
 * `ctx.db.normalizeId` is critical here: a malformed metadata string
 * would otherwise throw at the next `.get()` call and turn a signed
 * webhook into a 500 → SNAP retry loop. And a well-formed-but-
 * nonexistent id gets rejected too, since the whole point of routing
 * to the workspace table is that the workspace row exists.
 */
async function maybeExtractWorkspaceId(
  ctx: MutationCtx,
  object: Record<string, unknown>,
): Promise<Id<"workspaces"> | undefined> {
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const raw = pickString(metadata, "workspaceId");
  if (!raw) return undefined;
  const normalized = ctx.db.normalizeId("workspaces", raw);
  if (normalized === null) return undefined;
  const row = await ctx.db.get(normalized);
  if (row === null) return undefined;
  return normalized;
}

async function handleWorkspaceSubscription(
  ctx: MutationCtx,
  object: Record<string, unknown>,
  workspaceId: Id<"workspaces">,
  eventCreatedAt: number | undefined,
): Promise<void> {
  // `maybeExtractWorkspaceId` already verified the workspace exists
  // via normalizeId + get. No need to re-fetch here.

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
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const interval = pickInterval(object, metadata);
  const planKeyFromMetadata = pickString(metadata, "planKey");
  const seatsMetadataStr = pickString(metadata, "seats");
  const seatsFromMetadata = seatsMetadataStr
    ? Number(seatsMetadataStr)
    : NaN;

  // Always look up by workspaceId first — a webhook missing
  // `snap_subscription_id` (rare but possible for interim state)
  // would otherwise fall through to insert and create a second row.
  const byWorkspace = await ctx.db
    .query("workspaceSubscriptions")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  const bySubscription =
    snapSubscriptionId && byWorkspace?.snapSubscriptionId !== snapSubscriptionId
      ? await ctx.db
          .query("workspaceSubscriptions")
          .withIndex("by_snap_subscription", (q) =>
            q.eq("snapSubscriptionId", snapSubscriptionId),
          )
          .unique()
      : null;
  const existing = byWorkspace ?? bySubscription;
  if (isStaleEvent(existing, eventCreatedAt)) return;
  if (isForeignUnpaidEvent(existing, snapSubscriptionId, status)) return;

  const resolvedPlanKey = paidOnlyIfEntitled(
    status ?? existing?.status,
    planKeyFromMetadata ??
      (priceId ? await resolvePlanKeyForPriceId(ctx, priceId) : undefined) ??
      existing?.planKey ??
      "free",
  );
  // Seat count precedence: the row already bound to this subscription
  // (set at checkout, changed by `updateSeats`) → checkout metadata →
  // existing row → plan.includedSeats → 1. Metadata keeps the checkout
  // value forever, so it must not undo a later seat change.
  let seatCount: number;
  if (
    existing !== null &&
    existing.snapSubscriptionId === snapSubscriptionId &&
    existing.seatCount > 0
  ) {
    seatCount = existing.seatCount;
  } else if (Number.isFinite(seatsFromMetadata) && seatsFromMetadata > 0) {
    seatCount = Math.floor(seatsFromMetadata);
  } else if (existing?.seatCount && existing.seatCount > 0) {
    seatCount = existing.seatCount;
  } else {
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", resolvedPlanKey))
      .unique();
    seatCount = plan?.includedSeats ?? 1;
  }

  if (existing === null) {
    await ctx.db.insert("workspaceSubscriptions", {
      workspaceId,
      planKey: resolvedPlanKey,
      since: Date.now(),
      lastEventAt: eventCreatedAt,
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
    return;
  }
  // Only include fields that were actually present in the SNAP
  // payload — an undefined pick would otherwise stomp existing
  // values like `cancelAtPeriodEnd: true` when SNAP omits the
  // field in an interim update. Review fix #13.
  const patch: Partial<Doc<"workspaceSubscriptions">> = {
    planKey: resolvedPlanKey,
    seatCount,
  };
  if (eventCreatedAt !== undefined) patch.lastEventAt = eventCreatedAt;
  if (snapSubscriptionId !== undefined)
    patch.snapSubscriptionId = snapSubscriptionId;
  if (snapCustomerId !== undefined) patch.snapCustomerId = snapCustomerId;
  if (status !== undefined) patch.status = status;
  if (currentPeriodEnd !== undefined)
    patch.currentPeriodEnd = currentPeriodEnd;
  if (cancelAtPeriodEnd !== undefined)
    patch.cancelAtPeriodEnd = cancelAtPeriodEnd;
  if (trialEnd !== undefined) patch.trialEndsAt = trialEnd;
  if (interval !== undefined) patch.interval = interval;
  if (latestInvoiceId !== undefined) patch.latestInvoiceId = latestInvoiceId;
  await ctx.db.patch(existing._id, patch);
}

async function handleWorkspaceSubscriptionDeleted(
  ctx: MutationCtx,
  object: Record<string, unknown>,
  eventCreatedAt: number | undefined,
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
  // Drop planKey → free but hold seatCount at the greater of the
  // current cap and the free plan's included seats. Immediately
  // slamming to 1 would leave existing members over-cap with no
  // recourse until the admin removes them one-by-one; better to let
  // them keep their current seats and require an explicit downgrade
  // to trim. Review fix #14.
  const freePlan = await ctx.db
    .query("plans")
    .withIndex("by_key", (q) => q.eq("key", "free"))
    .unique();
  const freeSeats = freePlan?.includedSeats ?? 5;
  await ctx.db.patch(existing._id, {
    planKey: "free",
    seatCount: Math.max(existing.seatCount, freeSeats),
    status: "canceled",
    cancelAtPeriodEnd: false,
    interval: undefined,
    currentPeriodEnd: undefined,
    trialEndsAt: undefined,
    lastEventAt: newerOf(existing.lastEventAt, eventCreatedAt),
  });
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
