import { ConvexError } from "convex/values";
import { snap } from "./providers/snap";

/**
 * Provider-neutral payment interface. Billing code (billing.ts,
 * workspaceBilling.ts, billing/webhook.ts) talks only to this; the
 * provider-specific REST calls live in `providers/<name>.ts`.
 *
 * Ids (price, subscription, customer, payment) are opaque provider
 * strings. They are stored in the `snap*` DB fields — renaming those
 * is a data migration, so they keep their SNAP names for now.
 *
 * Adding a second provider: implement `PaymentProvider` in
 * `providers/<name>.ts` and switch on an env var here, e.g.
 * `process.env.BILLING_PROVIDER === "stripe" ? stripe : snap`. Its
 * `verifyWebhook` must emit SNAP's event type names, and
 * `billing/webhook.ts#dispatch` still parses SNAP's envelope/object
 * field names from the stored raw payload — that parsing would need to
 * move behind the interface too.
 */

export type CheckoutSession = { id: string; url: string };

export type WebhookEvent = { id: string; type: string; livemode: boolean };

/** Thrown by `verifyWebhook`; `status` is the HTTP code to answer with. */
export class WebhookError extends Error {
  constructor(
    readonly status: 400 | 500,
    message: string,
  ) {
    super(message);
  }
}

export interface PaymentProvider {
  /** Recurring checkout for `priceId` × `quantity`. */
  createSubscriptionCheckout(args: {
    priceId: string;
    quantity?: number;
    amountCents: number;
    successUrl: string;
    cancelUrl: string;
    metadata: Record<string, string>;
    idempotencyKey?: string;
  }): Promise<CheckoutSession>;
  /** One-time payment of `amountCents` (USD). Webhook is authoritative. */
  createOneTimeCheckout(args: {
    amountCents: number;
    successUrl: string;
    cancelUrl: string;
    metadata: Record<string, string>;
    idempotencyKey?: string;
  }): Promise<CheckoutSession>;
  cancelSubscription(
    subscriptionId: string,
    args: { atPeriodEnd: boolean },
  ): Promise<void>;
  resumeSubscription(subscriptionId: string): Promise<void>;
  createPortalSession(args: {
    customerId: string;
    returnUrl: string;
    expiresInSeconds?: number;
  }): Promise<{ url: string }>;
  /** Authenticates the raw body; throws `WebhookError` on any failure. */
  verifyWebhook(rawBody: string, headers: Headers): Promise<WebhookEvent>;
  /** Refunds `amountCents`, or the whole remaining balance when omitted. */
  refund(args: {
    paymentId: string;
    amountCents?: number;
    reason?: string;
    /** Required: a random per-call key would let a retry refund twice. */
    idempotencyKey: string;
  }): Promise<{ id: string; status: string }>;
}

export function getProvider(): PaymentProvider {
  return snap;
}

/**
 * Client-supplied success/cancel/return URLs must stay on our own site
 * (SITE_URL) so checkout / portal can't be used as an open redirect.
 * Accepts absolute URLs or site-relative paths; returns the absolute URL.
 */
export function requireSiteUrl(url: string): string {
  const siteUrl = process.env.SITE_URL;
  if (siteUrl === undefined || siteUrl.length === 0) {
    throw new Error(
      "Missing environment variable SITE_URL. Set it on the Convex deployment (npx convex env set SITE_URL <value>).",
    );
  }
  const site = new URL(siteUrl);
  let parsed: URL;
  try {
    parsed = new URL(url, site);
  } catch {
    throw new ConvexError("Invalid redirect URL");
  }
  if (parsed.origin !== site.origin) {
    throw new ConvexError("Redirect URL must point at this site");
  }
  return parsed.toString();
}
