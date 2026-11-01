import {serverEnvironment} from '../../../../../../../shared/server-environment';
import type { BillingEvent, SubscriptionStatus } from "../events";
import {
  type PaymentProvider,
  type WebhookEvent,
  WebhookError,
} from "../provider";

// SNAP flow: checkout sessions are one-time payments only (no `mode`),
// so a subscription is bought like this:
//   1. POST /v1/customers once per user / workspace; we store the id and
//      reuse it (SNAP has no customer lookup).
//   2. POST /v1/subscriptions {customerId, priceId, metadata}. It stays
//      `incomplete` until its first invoice is paid (expires after 24h).
//   3. Workspaces with extra seats: POST /v1/subscriptions/:id/items
//      {priceId, quantity}.
//   4. GET /v1/invoices/:latest_invoice_id. A draft has no
//      hosted_invoice_url until POST /v1/invoices/:id/send.
//   5. Redirect the payer to hosted_invoice_url. Access is granted only
//      by the webhook (invoice.paid / subscription.updated → active).

/**
 * SNAP implementation of `PaymentProvider`. Default-runtime module —
 * uses global `fetch` and Web Crypto (`crypto.subtle`) so it slots into
 * both mutations and httpActions without needing "use node".
 *
 * Every mutating call sends an `Idempotency-Key` header derived from
 * a stable, business-scoped string so accidental double-clicks and
 * webhook-triggered retries can't create duplicate SNAP resources.
 *
 * Config comes from application server environment variables:
 *   SNAP_API_BASE_URL      e.g. https://api.snap.example.com  (no trailing /)
 *   SNAP_SECRET_KEY        sk_test_... / sk_live_...
 *   SNAP_WEBHOOK_SECRET    whsec_...
 *
 * Missing env vars throw when a function that needs them is called
 * so mutations that don't touch billing still work in dev without
 * SNAP configured.
 */

type SnapCheckoutSession = { id: string; url: string; expires_at: number };

function requireEnv(name: string): string {
  const value = serverEnvironment()[name];
  if (value === undefined || value.length === 0) {
    throw new Error(
      `Missing environment variable ${name}. Set it in the application server environment.`,
    );
  }
  return value;
}

function base(): string {
  return requireEnv("SNAP_API_BASE_URL").replace(/\/+$/, "");
}

/**
 * SNAP returns hosted invoice links as site-relative paths
 * ("/invoice/<token>"). They live on SNAP's public site, not ours, so
 * resolve them against SNAP_HOSTED_BASE_URL (e.g.
 * https://snap-website-plum.vercel.app). Absolute URLs pass through.
 */
function hostedUrl(url: string): string;
function hostedUrl(url: string | undefined): string | undefined;
function hostedUrl(url: string | undefined): string | undefined {
  if (url === undefined || /^https?:\/\//i.test(url)) return url;
  return new URL(url, `${requireEnv("SNAP_HOSTED_BASE_URL")}/`).toString();
}

/**
 * Randomly-generated 32-hex UUID used when no business-scoped key is
 * available. Falls back to `crypto.randomUUID()` when present.
 */
function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return Array.from({ length: 32 })
    .map(() => Math.floor(Math.random() * 16).toString(16))
    .join("");
}

async function snapFetch<T>(
  path: string,
  init: {
    method: "GET" | "POST";
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  },
): Promise<T> {
  const secret = requireEnv("SNAP_SECRET_KEY");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secret}`,
    Accept: "application/json",
  };
  if (init.method === "POST") {
    headers["Content-Type"] = "application/json";
    headers["Idempotency-Key"] = init.idempotencyKey ?? uuid();
  }
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(new Error("SNAP request timed out")), 15000);
  try {
    const res = await fetch(`${base()}${path}`, {
      method: init.method,
      headers,
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      let message = `SNAP ${init.method} ${path} failed (${res.status})`;
      try {
        const parsed = JSON.parse(text) as { error?: { message?: string } };
        if (parsed?.error?.message) message = `SNAP: ${parsed.error.message}`;
      } catch {
        // Non-JSON body — keep the generic message.
      }
      throw new Error(message);
    }
    return JSON.parse(text) as T;
  } finally {
    // Keep the deadline active while reading the response body as well.
    clearTimeout(deadline);
  }
}

// SNAP V1 is USD-only and rejects creates without `currency: "USD"`
// ("`currency` must be \"USD\" in V1"), even where its docs omit it.
const CURRENCY = "USD";

// ─── Unverified SNAP calls ─────────────────────────────────────────

// SNAP: unverified — confirm in sandbox (body shape and `{id}` response).
async function createSnapCustomer(
  body: { email?: string; name?: string; metadata: Record<string, string> },
  idempotencyKey: string,
): Promise<{ id: string }> {
  return await snapFetch<{ id: string }>("/v1/customers", {
    method: "POST",
    idempotencyKey,
    body: { ...body, currency: CURRENCY },
  });
}

// SNAP: unverified — confirm in sandbox (`{priceId, quantity}` → `{id}`).
async function addSubscriptionItem(
  subscriptionId: string,
  item: { priceId: string; quantity: number },
  idempotencyKey: string,
): Promise<{ id: string }> {
  return await snapFetch<{ id: string }>(
    `/v1/subscriptions/${encodeURIComponent(subscriptionId)}/items`,
    {
      method: "POST",
      idempotencyKey,
      body: { priceId: item.priceId, quantity: item.quantity },
    },
  );
}

// SNAP: unverified — confirm in sandbox (endpoint/method for changing an
// item's quantity, and whether quantity 0 is accepted).
async function updateSubscriptionItemQuantity(
  subscriptionId: string,
  itemId: string,
  quantity: number,
): Promise<void> {
  // Random idempotency key: this sets an absolute quantity, and a fixed
  // key would replay an old value after 5 → 6 → 5.
  await snapFetch(
    `/v1/subscriptions/${encodeURIComponent(subscriptionId)}/items/${encodeURIComponent(itemId)}`,
    { method: "POST", body: { quantity } },
  );
}

// ─── Provider implementation ───────────────────────────────────────

type SnapInvoice = { id: string; hosted_invoice_url?: string | null };

export const snap: PaymentProvider = {
  async createCustomer({ idempotencyKey, ...body }) {
    const customer = await createSnapCustomer(body, idempotencyKey);
    return { id: customer.id };
  },

  async createSubscription(args) {
    const sub = await snapFetch<{
      id: string;
      latest_invoice_id?: string | null;
    }>("/v1/subscriptions", {
      method: "POST",
      idempotencyKey: args.idempotencyKey,
      body: {
        customerId: args.customerId,
        priceId: args.priceId,
        currency: CURRENCY,
        metadata: args.metadata,
      },
    });
    // Added before the invoice is sent so the first invoice includes it.
    const seatItemId = args.seatItem
      ? (
          await addSubscriptionItem(
            sub.id,
            args.seatItem,
            `${args.idempotencyKey}:seats`,
          )
        ).id
      : undefined;
    if (!sub.latest_invoice_id) {
      throw new Error(`SNAP subscription ${sub.id} has no invoice`);
    }
    const invoicePath = `/v1/invoices/${encodeURIComponent(sub.latest_invoice_id)}`;
    let invoice = await snapFetch<SnapInvoice>(invoicePath, { method: "GET" });
    if (!invoice.hosted_invoice_url) {
      // Draft invoices have no pay link until sent. Send is idempotent.
      await snapFetch(`${invoicePath}/send`, {
        method: "POST",
        idempotencyKey: `send:${sub.latest_invoice_id}`,
        body: {},
      });
      invoice = await snapFetch<SnapInvoice>(invoicePath, { method: "GET" });
    }
    if (!invoice.hosted_invoice_url) {
      throw new Error(
        `SNAP invoice ${sub.latest_invoice_id} has no hosted_invoice_url`,
      );
    }
    return {
      subscriptionId: sub.id,
      invoiceId: sub.latest_invoice_id,
      payUrl: hostedUrl(invoice.hosted_invoice_url),
      seatItemId,
    };
  },

  async setSeatQuantity(subscriptionId, { itemId, priceId, quantity }) {
    if (itemId !== undefined) {
      await updateSubscriptionItemQuantity(subscriptionId, itemId, quantity);
      return { itemId };
    }
    if (priceId === undefined) {
      throw new Error("setSeatQuantity needs an itemId or a priceId");
    }
    const item = await addSubscriptionItem(
      subscriptionId,
      { priceId, quantity },
      `seat-item:${subscriptionId}`,
    );
    return { itemId: item.id };
  },

  async createOneTimeCheckout(args) {
    const session = await snapFetch<SnapCheckoutSession>(
      "/v1/checkout/sessions",
      {
        method: "POST",
        idempotencyKey: args.idempotencyKey,
        body: {
          amount: args.amountCents,
          currency: CURRENCY,
          successUrl: args.successUrl,
          cancelUrl: args.cancelUrl,
          metadata: args.metadata,
        },
      },
    );
    return { id: session.id, url: session.url };
  },

  async cancelSubscription(id, { atPeriodEnd }) {
    // No fixed idempotency key: a stable one would make SNAP replay the
    // first cancel after a cancel → resume → cancel sequence.
    await snapFetch(`/v1/subscriptions/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
      body: { at_period_end: atPeriodEnd },
    });
  },

  async resumeSubscription(id) {
    await snapFetch(`/v1/subscriptions/${encodeURIComponent(id)}/resume`, {
      method: "POST",
      body: {},
    });
  },

  async createPortalSession(args) {
    const session = await snapFetch<{ url: string }>("/v1/portal_sessions", {
      method: "POST",
      body: {
        // camelCase: SNAP rejects snake_case on this endpoint.
        customerId: args.customerId,
        returnUrl: args.returnUrl,
        expiresIn: args.expiresInSeconds,
      },
    });
    return { url: session.url };
  },

  async verifyWebhook(rawBody, headers) {
    const signature = headers.get("x-snap-signature");
    if (signature === null) throw new WebhookError(400, "Missing signature");
    const secret = serverEnvironment().SNAP_WEBHOOK_SECRET;
    if (secret === undefined || secret.length === 0) {
      console.error("SNAP_WEBHOOK_SECRET not set");
      throw new WebhookError(500, "Server misconfigured");
    }
    const ok = await verifyWebhookSignature({
      rawBody,
      signatureHeader: signature,
      secret,
    });
    if (!ok) throw new WebhookError(400, "Bad signature");
    let event: { id?: unknown; type?: unknown; livemode?: unknown };
    try {
      event = JSON.parse(rawBody) as typeof event;
    } catch {
      throw new WebhookError(400, "Bad JSON");
    }
    if (
      typeof event.id !== "string" ||
      !event.id ||
      typeof event.type !== "string" ||
      !event.type
    ) {
      throw new WebhookError(400, "Missing id/type");
    }
    const normalized: WebhookEvent = {
      id: event.id,
      type: event.type,
      livemode: event.livemode === true,
    };
    return normalized;
  },

  normalizeEvent(rawBody) {
    return normalizeSnapEvent(JSON.parse(rawBody) as unknown);
  },

  async refund({ paymentId, amountCents, reason, idempotencyKey }) {
    // SNAP requires an amount; default to the payment's refundable balance.
    let amount = amountCents;
    if (amount === undefined) {
      const payment = await snapFetch<{
        amount: number;
        refunded_amount?: number;
      }>(`/v1/payments/${encodeURIComponent(paymentId)}`, { method: "GET" });
      amount = payment.amount - (payment.refunded_amount ?? 0);
    }
    if (amount <= 0) throw new Error(`Nothing to refund on ${paymentId}`);
    const refund = await snapFetch<{ id: string; status: string }>(
      "/v1/refunds",
      {
        method: "POST",
        idempotencyKey,
        body: { transactionId: paymentId, amount, currency: CURRENCY, reason },
      },
    );
    return { id: refund.id, status: refund.status };
  },
};

// ─── Webhook payload → BillingEvent ────────────────────────────────

type Obj = Record<string, unknown>;

function asObj(v: unknown): Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Obj)
    : {};
}

/** SNAP sends snake_case; its V1 API also accepts / returns camelCase. */
function field(obj: Obj, snake: string): unknown {
  return (
    obj[snake] ??
    obj[snake.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())]
  );
}
function str(obj: Obj, key: string): string | undefined {
  const v = field(obj, key);
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
function num(obj: Obj, key: string): number | undefined {
  const v = field(obj, key);
  return typeof v === "number" ? v : undefined;
}
function bool(obj: Obj, key: string): boolean | undefined {
  const v = field(obj, key);
  return typeof v === "boolean" ? v : undefined;
}

const STATUSES: readonly string[] = [
  "incomplete",
  "incomplete_expired",
  "trialing",
  "active",
  "past_due",
  "canceled",
] satisfies SubscriptionStatus[];

function slugToPath(slug: string | undefined): string | undefined {
  return slug === undefined ? undefined : `/invoice/${encodeURIComponent(slug)}`;
}

/** Exported for tests; production goes through `snap.normalizeEvent`. */
export function normalizeSnapEvent(raw: unknown): BillingEvent {
  const envelope = asObj(raw);
  const type = typeof envelope.type === "string" ? envelope.type : "";
  // Live SNAP puts the object's fields straight on `data` (with
  // `data.object` = "invoice" | "subscription" | …), not on
  // `data.object` as its docs show; accept both shapes.
  const data = asObj(envelope.data);
  const object =
    typeof data.object === "object" ? asObj(data.object) : data;
  const occurredAt =
    num(envelope, "created_at") ??
    num(envelope, "created") ??
    num(object, "created_at");
  const metadata = asObj(object.metadata);
  switch (type) {
    case "subscription.created":
    case "subscription.updated":
    case "subscription.trial_will_end": {
      const status = str(object, "status");
      const interval = str(object, "interval");
      return {
        kind: "subscription.updated",
        occurredAt,
        providerSubscriptionId: str(object, "id"),
        customerId: str(object, "customer_id"),
        status:
          status !== undefined && STATUSES.includes(status)
            ? (status as SubscriptionStatus)
            : undefined,
        priceId: str(object, "price_id"),
        interval:
          interval === "month" || interval === "year" ? interval : undefined,
        currentPeriodEnd: num(object, "current_period_end"),
        cancelAtPeriodEnd: bool(object, "cancel_at_period_end"),
        trialEndsAt: num(object, "trial_end") ?? num(object, "trial_ends_at"),
        latestInvoiceId: str(object, "latest_invoice_id"),
        metadata,
      };
    }
    case "subscription.deleted":
      return {
        kind: "subscription.deleted",
        occurredAt,
        providerSubscriptionId: str(object, "id"),
        metadata,
      };
    case "invoice.paid":
    case "invoice.payment_failed":
      return {
        kind: type,
        occurredAt,
        invoiceId: str(object, "id"),
        // Live SNAP: subscription id in metadata, amount as `total`,
        // and only a slug for the hosted page.
        providerSubscriptionId:
          str(object, "subscription_id") ?? str(metadata, "subscription_id"),
        amountCents: num(object, "amount_due") ?? num(object, "total") ?? 0,
        currency: str(object, "currency"),
        hostedInvoiceUrl: hostedUrl(
          str(object, "hosted_invoice_url") ??
            slugToPath(str(object, "hosted_invoice_slug")),
        ),
        paidAt: num(object, "paid_at"),
        dueAt: num(object, "due_at"),
        metadata,
      };
    case "payment.succeeded":
    case "payment.failed":
      return {
        kind: type,
        occurredAt,
        paymentId: str(object, "id"),
        amountCents: num(object, "amount"),
        currency: str(object, "currency"),
        metadata,
      };
    // A completed checkout session names its payment in transaction_id.
    case "checkout.session.completed":
      return {
        kind: "payment.succeeded",
        occurredAt,
        paymentId: str(object, "transaction_id"),
        checkoutId: str(object, "id"),
        amountCents: num(object, "amount"),
        currency: str(object, "currency"),
        metadata,
      };
    default:
      return { kind: "unknown", occurredAt, type };
  }
}

// ─── Webhook signature verification ────────────────────────────────

/**
 * Parse a SNAP webhook signature header of the form
 *   `t=1738972800,v1=<hex>`
 * The header can carry multiple `v?` values; we take every one we
 * recognise (currently just v1) and try each until one matches.
 */
export function parseSignatureHeader(header: string): {
  timestamp: number;
  signatures: string[];
} | null {
  const parts = header.split(",").map((p) => p.trim());
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of parts) {
    const [k, v] = part.split("=", 2);
    if (k === "t") timestamp = Number(v);
    else if (k?.startsWith("v")) signatures.push(v);
  }
  if (timestamp === null || Number.isNaN(timestamp)) return null;
  if (signatures.length === 0) return null;
  return { timestamp, signatures };
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Constant-time comparison to defeat timing-oracle attacks. */
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * Verify a SNAP webhook. Returns `true` iff:
 *   1. `X-SNAP-Signature` parses cleanly
 *   2. Timestamp is within `toleranceSeconds` of `now`
 *   3. HMAC-SHA256(`<t>.<rawBody>`, secret) matches one of the header's v1 values
 *
 * Caller is responsible for enforcing per-event idempotency via the
 * event id — this function only checks authenticity + freshness.
 */
export async function verifyWebhookSignature(args: {
  rawBody: string;
  signatureHeader: string;
  secret: string;
  toleranceSeconds?: number;
  now?: number;
}): Promise<boolean> {
  const parsed = parseSignatureHeader(args.signatureHeader);
  if (parsed === null) return false;
  const tolerance = args.toleranceSeconds ?? 300;
  const now = Math.floor((args.now ?? Date.now()) / 1000);
  if (Math.abs(now - parsed.timestamp) > tolerance) return false;
  const message = `${parsed.timestamp}.${args.rawBody}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(args.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(message),
  );
  const expected = new Uint8Array(sig);
  for (const hex of parsed.signatures) {
    const candidate = hexToBytes(hex);
    if (timingSafeEqual(expected, candidate)) return true;
  }
  return false;
}

/**
 * Helper for tests / dev: sign a payload the same way SNAP would.
 * NOT used by production code.
 */
export async function signPayloadForTest(args: {
  rawBody: string;
  secret: string;
  timestamp: number;
}): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(args.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${args.timestamp}.${args.rawBody}`),
  );
  return `t=${args.timestamp},v1=${bytesToHex(new Uint8Array(sig))}`;
}
