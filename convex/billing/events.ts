import type { Doc } from "../_generated/dataModel";

/**
 * Provider-independent billing events. A provider's `normalizeEvent`
 * turns its raw webhook payload into one of these; `webhook.ts#dispatch`
 * and the billing handlers only ever see this shape.
 *
 * `metadata` is the metadata SomVerba attached at checkout (userId,
 * workspaceId, planKey, orderId, ...), passed through untouched.
 */

export type SubscriptionStatus = NonNullable<
  Doc<"userSubscriptions">["status"]
>;

type Metadata = Record<string, unknown>;

export type BillingEvent = {
  /** When the provider says the event happened (ms); orders delivery. */
  occurredAt?: number;
} & (
  | {
      kind: "subscription.updated";
      providerSubscriptionId?: string;
      customerId?: string;
      /** Undefined when the provider sent a status we don't model. */
      status?: SubscriptionStatus;
      priceId?: string;
      interval?: "month" | "year";
      currentPeriodEnd?: number;
      cancelAtPeriodEnd?: boolean;
      trialEndsAt?: number;
      latestInvoiceId?: string;
      metadata: Metadata;
    }
  | {
      kind: "subscription.deleted";
      providerSubscriptionId?: string;
      metadata: Metadata;
    }
  | {
      kind: "invoice.paid" | "invoice.payment_failed";
      invoiceId?: string;
      providerSubscriptionId?: string;
      amountCents: number;
      currency?: string;
      hostedInvoiceUrl?: string;
      paidAt?: number;
      dueAt?: number;
      metadata: Metadata;
    }
  | {
      kind: "payment.succeeded" | "payment.failed";
      paymentId?: string;
      checkoutId?: string;
      amountCents?: number;
      currency?: string;
      metadata: Metadata;
    }
  | { kind: "unknown"; type: string }
);

/**
 * Subscription status changes the webhook may apply. Same-status
 * updates (period end, cancel flag, ...) are always allowed; anything
 * else not listed — e.g. a stale `active` after `canceled` — is ignored.
 */
const TRANSITIONS: Record<SubscriptionStatus, readonly SubscriptionStatus[]> = {
  incomplete: ["active", "trialing", "incomplete_expired", "canceled"],
  trialing: ["active", "past_due", "canceled"],
  // active → trialing: a trial added to a running subscription.
  active: ["trialing", "past_due", "canceled"],
  past_due: ["active", "canceled"],
  canceled: [],
  // Only so a late subscription.deleted still tidies the row.
  incomplete_expired: ["canceled"],
};

export function canTransition(
  from: SubscriptionStatus,
  to: SubscriptionStatus,
): boolean {
  return from === to || TRANSITIONS[from].includes(to);
}
