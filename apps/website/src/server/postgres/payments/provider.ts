import {serverEnvironment} from '../../../../../../shared/server-environment';

import type { BillingEvent } from "./events";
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
 * `serverEnvironment().BILLING_PROVIDER === "stripe" ? stripe : snap`. Its
 * `normalizeEvent` maps its webhook payloads to `BillingEvent`s; no code
 * outside `providers/` reads a raw provider payload.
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
  /** Creates a billing customer. There is no lookup: the caller stores
   *  the id and reuses it for every later subscription. */
  createCustomer(args: {
    email?: string;
    name?: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }): Promise<{ id: string }>;
  /**
   * Creates an unpaid subscription (plus an optional per-seat item) and
   * returns its first invoice's payment page. Access is granted only by
   * the webhook once that invoice is paid — never by the redirect.
   */
  createSubscription(args: {
    customerId: string;
    priceId: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
    seatItem?: { priceId: string; quantity: number };
  }): Promise<{
    subscriptionId: string;
    invoiceId: string;
    payUrl: string;
    seatItemId?: string;
  }>;
  /** Sets the seat item's quantity; adds the item (needs `priceId`)
   *  when `itemId` is absent. Returns the item id. */
  setSeatQuantity(
    subscriptionId: string,
    args: { itemId?: string; priceId?: string; quantity: number },
  ): Promise<{ itemId: string }>;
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
  /** Maps a verified raw webhook body (as stored in `billingEvents`) to
   *  a provider-independent event. Throws on unparseable JSON. */
  normalizeEvent(rawBody: string): BillingEvent;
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
  const siteUrl = (serverEnvironment().NEON_AUTH_URL ?? serverEnvironment().SITE_URL);
  if (siteUrl === undefined || siteUrl.length === 0) {
    throw new Error(
      "Missing environment variable SITE_URL. Set SITE_URL or NEON_AUTH_URL in the application server environment.",
    );
  }
  const site = new URL(siteUrl);
  let parsed: URL;
  try {
    parsed = new URL(url, site);
  } catch {
    throw new Error("Invalid redirect URL");
  }
  if (parsed.origin !== site.origin) {
    throw new Error("Redirect URL must point at this site");
  }
  return parsed.toString();
}
