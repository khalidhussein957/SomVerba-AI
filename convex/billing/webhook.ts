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
import {
  type BillingEvent,
  canTransition,
  type SubscriptionStatus,
} from "./events";
import { getProvider, type WebhookEvent, WebhookError } from "./provider";

/**
 * Payment webhook receiver. The provider authenticates the request
 * (SNAP: `X-SNAP-Signature` HMAC), then `dispatch` checks `event.id`
 * for idempotency, has the provider normalize the stored payload into a
 * `BillingEvent` and routes on that. Nothing here reads provider fields.
 *
 * Returns 200 for any event we successfully persist — even ones we
 * don't recognise — so SNAP doesn't retry forever. Signature failure
 * returns 400. Retryable server errors return 500 so SNAP retries per
 * its exponential-backoff schedule.
 */

type SubscriptionEvent = Extract<BillingEvent, { kind: "subscription.updated" }>;
type SubscriptionDeletedEvent = Extract<
  BillingEvent,
  { kind: "subscription.deleted" }
>;
type InvoiceEvent = Extract<
  BillingEvent,
  { kind: "invoice.paid" | "invoice.payment_failed" }
>;

/** What a handler touched; `ignored` says why it skipped the event. */
type Outcome = {
  userId?: Id<"users">;
  workspaceId?: Id<"workspaces">;
  ignored?: string;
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
    const outcome = await route(
      ctx,
      getProvider().normalizeEvent(args.payload),
    );
    if (outcome.ignored !== undefined) {
      console.warn(`billing event ${args.snapEventId}: ${outcome.ignored}`);
    }
    await ctx.db.patch(eventRowId, {
      processedAt: Date.now(),
      userId: outcome.userId,
      workspaceId: outcome.workspaceId,
      ignoredReason: outcome.ignored,
      errorMessage: undefined,
    });
    return "processed";
  },
});

async function route(ctx: MutationCtx, event: BillingEvent): Promise<Outcome> {
  if (event.kind === "unknown") return {}; // audit only
  // Phase 9.2: workspace-scoped events (metadata.workspaceId set at
  // checkout) route into `workspaceSubscriptions`, not `userSubscriptions`.
  const workspaceId = await maybeExtractWorkspaceId(ctx, event.metadata);
  switch (event.kind) {
    // Credit packs (credits.buyPack) fulfil the paymentOrders row the
    // metadata names; the order's status makes the grant happen once.
    case "payment.succeeded":
    case "payment.failed": {
      if (event.metadata.kind !== "credit_pack") return { workspaceId };
      const payment = {
        metadata: event.metadata,
        paymentId: event.paymentId,
        checkoutId: event.checkoutId,
        amountCents: event.amountCents,
        currency: event.currency,
      };
      const userId =
        event.kind === "payment.succeeded"
          ? await fulfilCreditOrder(ctx, payment)
          : await failCreditOrder(ctx, payment);
      return { userId, workspaceId };
    }
    case "subscription.updated":
      if (workspaceId === undefined) return await handleSubscription(ctx, event);
      return {
        workspaceId,
        ignored: await handleWorkspaceSubscription(ctx, event, workspaceId),
      };
    case "subscription.deleted":
      if (workspaceId === undefined) {
        return await handleSubscriptionDeleted(ctx, event);
      }
      return {
        workspaceId,
        ignored: await handleWorkspaceSubscriptionDeleted(ctx, event),
      };
    case "invoice.paid":
    case "invoice.payment_failed": {
      const invoice = await handleInvoice(ctx, event, workspaceId);
      return {
        userId: invoice?.userId,
        workspaceId: invoice?.workspaceId ?? workspaceId,
      };
    }
  }
}

/**
 * Re-run stored events through `route`, oldest first. For events that
 * were processed before the normalizer understood a payload shape
 * (SNAP won't resend them). Handlers are safe to repeat: invoices
 * upsert by id, credit orders grant once, subscriptions skip stale
 * or illegal transitions. Run by an operator from the CLI.
 */
export const reprocess = internalMutation({
  args: { snapEventIds: v.array(v.string()) },
  returns: v.array(v.string()),
  handler: async (ctx, { snapEventIds }) => {
    if (snapEventIds.length > 50) throw new Error("At most 50 events per call");
    const rows = [];
    for (const id of snapEventIds) {
      const row = await ctx.db
        .query("billingEvents")
        .withIndex("by_event", (q) => q.eq("snapEventId", id))
        .unique();
      if (row !== null) rows.push(row);
    }
    rows.sort((a, b) => a.receivedAt - b.receivedAt);
    const results: string[] = [];
    for (const row of rows) {
      const outcome = await route(
        ctx,
        getProvider().normalizeEvent(row.payload),
      );
      await ctx.db.patch(row._id, {
        processedAt: Date.now(),
        userId: outcome.userId,
        workspaceId: outcome.workspaceId,
        ignoredReason: outcome.ignored,
        errorMessage: undefined,
      });
      results.push(`${row.snapEventId} ${row.type}: ${outcome.ignored ?? "ok"}`);
    }
    return results;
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
  event: SubscriptionEvent,
): Promise<Outcome> {
  const { providerSubscriptionId, customerId, priceId, status, metadata } =
    event;
  const eventCreatedAt = event.occurredAt;
  const interval = event.interval ?? metadataInterval(metadata);

  const bySubscription = providerSubscriptionId
    ? await ctx.db
        .query("userSubscriptions")
        .withIndex("by_snap_subscription", (q) =>
          q.eq("snapSubscriptionId", providerSubscriptionId),
        )
        .unique()
    : null;
  const userId = await resolveWebhookUserId(ctx, {
    existing: bySubscription,
    userIdFromMetadata: pickString(metadata, "userId"),
    customerId,
  });
  if (userId === undefined) return {};

  // Once we know the user, ALWAYS prefer patching their existing row
  // (from startCheckout or an earlier webhook) over inserting, so the
  // caller never ends up with two rows.
  const existing =
    bySubscription ??
    (await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique());

  const ignored = skipReason(existing, event);
  if (ignored !== undefined) return { userId, ignored };

  const planKey = paidOnlyIfEntitled(
    status ?? existing?.status,
    pickString(metadata, "planKey") ??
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
      snapSubscriptionId: providerSubscriptionId,
      snapCustomerId: customerId,
      status,
      currentPeriodEnd: event.currentPeriodEnd,
      cancelAtPeriodEnd: event.cancelAtPeriodEnd,
      trialEndsAt: event.trialEndsAt,
      interval,
      latestInvoiceId: event.latestInvoiceId,
    });
    return { userId };
  }
  await ctx.db.patch(existing._id, {
    planKey,
    ...presentFields(event, interval),
  });
  return { userId };
}

async function handleSubscriptionDeleted(
  ctx: MutationCtx,
  event: SubscriptionDeletedEvent,
): Promise<Outcome> {
  const { providerSubscriptionId } = event;
  if (!providerSubscriptionId) return {};
  const existing = await ctx.db
    .query("userSubscriptions")
    .withIndex("by_snap_subscription", (q) =>
      q.eq("snapSubscriptionId", providerSubscriptionId),
    )
    .unique();
  if (existing === null) return {};
  const ignored = illegalTransition(existing.status, "canceled");
  if (ignored !== undefined) return { userId: existing.userId, ignored };
  // Drop the user back to the free plan; retain the SNAP ids for audit.
  await ctx.db.patch(existing._id, {
    planKey: "free",
    status: "canceled",
    cancelAtPeriodEnd: false,
    interval: undefined,
    currentPeriodEnd: undefined,
    trialEndsAt: undefined,
    lastEventAt: newerOf(existing.lastEventAt, event.occurredAt),
  });
  return { userId: existing.userId };
}

async function handleInvoice(
  ctx: MutationCtx,
  event: InvoiceEvent,
  workspaceIdFromMetadata: Id<"workspaces"> | undefined,
): Promise<
  | {
      userId?: Id<"users">;
      workspaceId?: Id<"workspaces">;
    }
  | undefined
> {
  const { invoiceId, providerSubscriptionId } = event;
  if (!invoiceId) return undefined;
  const currency = (event.currency ?? "USD").toUpperCase();
  const status = event.kind === "invoice.paid" ? "paid" : "payment_failed";

  if (event.kind === "invoice.paid" && providerSubscriptionId) {
    await activateOnPaidInvoice(ctx, providerSubscriptionId, event.occurredAt);
  }

  // Attribution rules (Phase 9.2 review fixes #3/#4):
  //   - Require the subscription id for confident routing — the
  //     customer id alone can collide across a user's personal +
  //     workspace subs (same billing email), causing invoices to land
  //     under the wrong owner.
  //   - Workspace invoices leave `userId` unset — attributing to
  //     `workspace.ownerUserId` would leak them into the owner's
  //     personal /dashboard/subscription invoice tab and get sticky
  //     under ownership transfer.
  //   - Metadata `workspaceId` on the payload wins over any
  //     customer-id-based lookup so a forged customer id can't
  //     override intent set at checkout.
  let userId: Id<"users"> | undefined;
  let workspaceId = workspaceIdFromMetadata;

  if (workspaceId === undefined && providerSubscriptionId) {
    // No metadata hint — resolve strictly by subscription id.
    const wsSub = await ctx.db
      .query("workspaceSubscriptions")
      .withIndex("by_snap_subscription", (q) =>
        q.eq("snapSubscriptionId", providerSubscriptionId),
      )
      .unique();
    if (wsSub !== null) {
      workspaceId = wsSub.workspaceId;
    } else {
      const sub = await ctx.db
        .query("userSubscriptions")
        .withIndex("by_snap_subscription", (q) =>
          q.eq("snapSubscriptionId", providerSubscriptionId),
        )
        .unique();
      if (sub !== null) userId = sub.userId;
    }
  } else if (workspaceId === undefined) {
    // No subscription id AND no workspace metadata — fall back to
    // metadata.userId for user-scoped events only. A customer-id-only
    // lookup is deliberately NOT used here; per #3/#4, ambiguity must
    // fail-closed rather than route to the wrong tenant.
    userId = await resolveWebhookUserId(ctx, {
      existing: null,
      userIdFromMetadata: pickString(event.metadata, "userId"),
      customerId: undefined,
    });
  }

  if (workspaceId === undefined && userId === undefined) return undefined;

  const existing = await ctx.db
    .query("invoices")
    .withIndex("by_snap_invoice", (q) => q.eq("snapInvoiceId", invoiceId))
    .unique();
  const now = Date.now();
  const fields = {
    status,
    amountCents: event.amountCents,
    currency,
    hostedUrl: event.hostedInvoiceUrl,
    paidAt: event.paidAt,
    dueAt: event.dueAt,
    updatedAt: now,
  } as const;
  if (existing === null) {
    await ctx.db.insert("invoices", {
      userId,
      workspaceId,
      snapInvoiceId: invoiceId,
      snapSubscriptionId: providerSubscriptionId,
      ...fields,
    });
  } else {
    await ctx.db.patch(existing._id, {
      ...fields,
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
  providerSubscriptionId: string,
  eventCreatedAt: number | undefined,
): Promise<void> {
  const row =
    (await ctx.db
      .query("workspaceSubscriptions")
      .withIndex("by_snap_subscription", (q) =>
        q.eq("snapSubscriptionId", providerSubscriptionId),
      )
      .unique()) ??
    (await ctx.db
      .query("userSubscriptions")
      .withIndex("by_snap_subscription", (q) =>
        q.eq("snapSubscriptionId", providerSubscriptionId),
      )
      .unique());
  if (row === null) return;
  if (row.status !== "incomplete") return;
  await ctx.db.patch(row._id, {
    status: "active",
    lastEventAt: newerOf(row.lastEventAt, eventCreatedAt),
  });
}

// ─── Event guards ──────────────────────────────────────────────────

/**
 * Why a subscription event must not be applied to `existing`, if it
 * mustn't: out of order, a foreign unpaid subscription, or a status
 * change the transition table forbids.
 */
function skipReason(
  existing: {
    lastEventAt?: number;
    status?: SubscriptionStatus;
    snapSubscriptionId?: string;
  } | null,
  event: SubscriptionEvent,
): string | undefined {
  if (existing === null) return undefined;
  if (isStaleEvent(existing, event.occurredAt)) return "stale event";
  const { providerSubscriptionId, status } = event;
  const sameSubscription =
    existing.snapSubscriptionId === undefined ||
    providerSubscriptionId === undefined ||
    existing.snapSubscriptionId === providerSubscriptionId;
  // The row is bound to a different subscription (e.g. an abandoned
  // earlier checkout expiring after a new one started). Only an
  // entitling status may take the row over.
  if (!sameSubscription) {
    return status === "active" || status === "trialing"
      ? undefined
      : "unpaid event for a different subscription";
  }
  return illegalTransition(existing.status, status);
}

function illegalTransition(
  from: SubscriptionStatus | undefined,
  to: SubscriptionStatus | undefined,
): string | undefined {
  if (from === undefined || to === undefined || canTransition(from, to)) {
    return undefined;
  }
  return `illegal status transition ${from} -> ${to}`;
}

/**
 * SNAP doesn't guarantee delivery order. Skip a subscription event
 * older than the newest one already applied to the row, so a late
 * `subscription.updated` can't resurrect a row after `.deleted`. Ties
 * against a canceled row are also skipped (deleted is terminal).
 */
function isStaleEvent(
  existing: { lastEventAt?: number; status?: string },
  eventCreatedAt: number | undefined,
): boolean {
  if (eventCreatedAt === undefined) return false;
  if (existing.lastEventAt === undefined) return false;
  return (
    eventCreatedAt < existing.lastEventAt ||
    (eventCreatedAt === existing.lastEventAt && existing.status === "canceled")
  );
}

// ─── Helpers ───────────────────────────────────────────────────────

/**
 * Only the fields the event actually carried. Undefined values would
 * otherwise stomp existing state — e.g. an update that omits the
 * cancel flag would clear a scheduled cancellation set by an earlier
 * event. Review fix #13.
 */
function presentFields(
  event: SubscriptionEvent,
  interval: "month" | "year" | undefined,
) {
  const all = {
    lastEventAt: event.occurredAt,
    snapSubscriptionId: event.providerSubscriptionId,
    snapCustomerId: event.customerId,
    status: event.status,
    currentPeriodEnd: event.currentPeriodEnd,
    cancelAtPeriodEnd: event.cancelAtPeriodEnd,
    trialEndsAt: event.trialEndsAt,
    interval,
    latestInvoiceId: event.latestInvoiceId,
  };
  return Object.fromEntries(
    Object.entries(all).filter(([, value]) => value !== undefined),
  ) as Partial<typeof all>;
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
  status: SubscriptionStatus | undefined,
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
function metadataInterval(
  metadata: Record<string, unknown>,
): "month" | "year" | undefined {
  const v = pickString(metadata, "interval");
  return v === "month" || v === "year" ? v : undefined;
}

/**
 * Resolve which authenticated user a webhook event belongs to.
 *
 * Order of trust:
 *   1. existing subscription row (matched by provider subscription id)
 *   2. provider customer id already mapped to a userSubscriptions row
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
    customerId: string | undefined;
  },
): Promise<Id<"users"> | undefined> {
  if (args.existing !== null) return args.existing.userId;
  const { customerId } = args;
  if (customerId) {
    const byCustomer = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_snap_customer", (q) => q.eq("snapCustomerId", customerId))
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
 * If the event metadata carries `workspaceId`, return the id so the
 * dispatcher can route the event to the workspace table.
 *
 * `ctx.db.normalizeId` is critical here: a malformed metadata string
 * would otherwise throw at the next `.get()` call and turn a signed
 * webhook into a 500 → SNAP retry loop. And a well-formed-but-
 * nonexistent id gets rejected too, since the whole point of routing
 * to the workspace table is that the workspace row exists.
 */
async function maybeExtractWorkspaceId(
  ctx: MutationCtx,
  metadata: Record<string, unknown>,
): Promise<Id<"workspaces"> | undefined> {
  const raw = pickString(metadata, "workspaceId");
  if (!raw) return undefined;
  const normalized = ctx.db.normalizeId("workspaces", raw);
  if (normalized === null) return undefined;
  const row = await ctx.db.get(normalized);
  if (row === null) return undefined;
  return normalized;
}

/** Returns why the event was skipped, if it was. */
async function handleWorkspaceSubscription(
  ctx: MutationCtx,
  event: SubscriptionEvent,
  workspaceId: Id<"workspaces">,
): Promise<string | undefined> {
  // `maybeExtractWorkspaceId` already verified the workspace exists
  // via normalizeId + get. No need to re-fetch here.
  const { providerSubscriptionId, customerId, priceId, status, metadata } =
    event;
  const interval = event.interval ?? metadataInterval(metadata);
  const seatsMetadataStr = pickString(metadata, "seats");
  const seatsFromMetadata = seatsMetadataStr
    ? Number(seatsMetadataStr)
    : NaN;

  // Always look up by workspaceId first — an event missing the
  // subscription id (rare but possible for interim state) would
  // otherwise fall through to insert and create a second row.
  const byWorkspace = await ctx.db
    .query("workspaceSubscriptions")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  const bySubscription =
    providerSubscriptionId &&
    byWorkspace?.snapSubscriptionId !== providerSubscriptionId
      ? await ctx.db
          .query("workspaceSubscriptions")
          .withIndex("by_snap_subscription", (q) =>
            q.eq("snapSubscriptionId", providerSubscriptionId),
          )
          .unique()
      : null;
  const existing = byWorkspace ?? bySubscription;
  const ignored = skipReason(existing, event);
  if (ignored !== undefined) return ignored;

  const resolvedPlanKey = paidOnlyIfEntitled(
    status ?? existing?.status,
    pickString(metadata, "planKey") ??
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
    existing.snapSubscriptionId === providerSubscriptionId &&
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
      lastEventAt: event.occurredAt,
      seatCount,
      snapSubscriptionId: providerSubscriptionId,
      snapCustomerId: customerId,
      status,
      currentPeriodEnd: event.currentPeriodEnd,
      cancelAtPeriodEnd: event.cancelAtPeriodEnd,
      trialEndsAt: event.trialEndsAt,
      interval,
      latestInvoiceId: event.latestInvoiceId,
    });
    return undefined;
  }
  await ctx.db.patch(existing._id, {
    planKey: resolvedPlanKey,
    seatCount,
    ...presentFields(event, interval),
  });
  return undefined;
}

/** Returns why the event was skipped, if it was. */
async function handleWorkspaceSubscriptionDeleted(
  ctx: MutationCtx,
  event: SubscriptionDeletedEvent,
): Promise<string | undefined> {
  const { providerSubscriptionId } = event;
  if (!providerSubscriptionId) return undefined;
  const existing = await ctx.db
    .query("workspaceSubscriptions")
    .withIndex("by_snap_subscription", (q) =>
      q.eq("snapSubscriptionId", providerSubscriptionId),
    )
    .unique();
  if (existing === null) return undefined;
  const ignored = illegalTransition(existing.status, "canceled");
  if (ignored !== undefined) return ignored;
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
    lastEventAt: newerOf(existing.lastEventAt, event.occurredAt),
  });
  return undefined;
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
