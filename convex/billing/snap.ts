import { ConvexError } from "convex/values";
/**
 * SNAP payments API client. Default-runtime module — uses global
 * `fetch` and Web Crypto (`crypto.subtle`) so it slots into both
 * mutations and httpActions without needing "use node".
 *
 * Every mutating call sends an `Idempotency-Key` header derived from
 * a stable, business-scoped string so accidental double-clicks and
 * webhook-triggered retries can't create duplicate SNAP resources.
 *
 * Config comes from env vars set on the Convex deployment:
 *   SNAP_API_BASE_URL      e.g. https://api.snap.example.com  (no trailing /)
 *   SNAP_SECRET_KEY        sk_test_... / sk_live_...
 *   SNAP_WEBHOOK_SECRET    whsec_...
 *   SITE_URL               public app origin; redirect URLs must match it
 *
 * Missing env vars throw when a function that needs them is called
 * so mutations that don't touch billing still work in dev without
 * SNAP configured.
 */

export type SnapCheckoutSession = {
  id: string;
  url: string;
  expires_at: number;
  object: "checkout.session";
};

export type SnapSubscriptionStatus =
  | "incomplete"
  | "incomplete_expired"
  | "trialing"
  | "active"
  | "past_due"
  | "canceled";

export type SnapSubscription = {
  id: string;
  object: "subscription";
  customer_id: string;
  price_id: string;
  status: SnapSubscriptionStatus;
  current_period_end?: number;
  cancel_at_period_end?: boolean;
  trial_end?: number;
  latest_invoice_id?: string;
  interval?: "month" | "year";
  metadata?: Record<string, string>;
};

export type SnapInvoice = {
  id: string;
  object: "invoice";
  amount_due: number;
  amount_paid: number;
  currency: string;
  status: "draft" | "open" | "paid" | "void" | "payment_failed";
  hosted_url?: string;
  paid_at?: number;
  due_at?: number;
  subscription_id?: string;
  customer_id?: string;
};

export type SnapPortalSession = {
  id: string;
  url: string;
  expires_at: number;
  object: "portal.session";
};

export type SnapEventEnvelope<T = unknown> = {
  id: string;
  type: string;
  created_at: number;
  livemode: boolean;
  data: { object: T };
  request_id?: string;
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(
      `Missing environment variable ${name}. Set it on the Convex deployment (npx convex env set ${name} <value>).`,
    );
  }
  return value;
}

function base(): string {
  return requireEnv("SNAP_API_BASE_URL").replace(/\/+$/, "");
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
  const res = await fetch(`${base()}${path}`, {
    method: init.method,
    headers,
    body: init.body ? JSON.stringify(init.body) : undefined,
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
}

// ─── Redirect URLs ─────────────────────────────────────────────────

/**
 * Client-supplied success/cancel/return URLs must stay on our own site
 * (SITE_URL) so checkout / portal can't be used as an open redirect.
 * Accepts absolute URLs or site-relative paths; returns the absolute URL.
 */
export function requireSiteUrl(url: string): string {
  const site = new URL(requireEnv("SITE_URL"));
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

// ─── Checkout sessions ─────────────────────────────────────────────

/**
 * Recurring-subscription checkout: SNAP creates the subscription on
 * `priceId` × `quantity` once the customer pays. `amountCents` is sent
 * alongside as the expected total (display / sanity check).
 */
export async function createCheckoutSession(args: {
  priceId: string;
  quantity?: number;
  amountCents: number;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
  metadata?: Record<string, string>;
  idempotencyKey?: string;
}): Promise<SnapCheckoutSession> {
  return await snapFetch<SnapCheckoutSession>("/v1/checkout/sessions", {
    method: "POST",
    idempotencyKey: args.idempotencyKey,
    body: {
      mode: "subscription",
      price_id: args.priceId,
      quantity: args.quantity ?? 1,
      amount: args.amountCents,
      successUrl: args.successUrl,
      cancelUrl: args.cancelUrl,
      customer: args.customerEmail ? { email: args.customerEmail } : undefined,
      metadata: args.metadata,
    },
  });
}

// ─── Subscriptions ─────────────────────────────────────────────────

export async function cancelSubscription(
  id: string,
  args: { atPeriodEnd: boolean; idempotencyKey?: string },
): Promise<SnapSubscription> {
  return await snapFetch<SnapSubscription>(
    `/v1/subscriptions/${encodeURIComponent(id)}/cancel`,
    {
      method: "POST",
      idempotencyKey: args.idempotencyKey,
      body: { at_period_end: args.atPeriodEnd },
    },
  );
}

export async function resumeSubscription(
  id: string,
  args: { idempotencyKey?: string } = {},
): Promise<SnapSubscription> {
  return await snapFetch<SnapSubscription>(
    `/v1/subscriptions/${encodeURIComponent(id)}/resume`,
    {
      method: "POST",
      idempotencyKey: args.idempotencyKey,
      body: {},
    },
  );
}

// ─── Portal sessions ───────────────────────────────────────────────

export async function createPortalSession(args: {
  customerId: string;
  returnUrl: string;
  expiresInSeconds?: number;
  idempotencyKey?: string;
}): Promise<SnapPortalSession> {
  return await snapFetch<SnapPortalSession>("/v1/portal_sessions", {
    method: "POST",
    idempotencyKey: args.idempotencyKey,
    body: {
      customer_id: args.customerId,
      return_url: args.returnUrl,
      expires_in: args.expiresInSeconds,
    },
  });
}

// ─── Invoices ──────────────────────────────────────────────────────

export async function getInvoice(id: string): Promise<SnapInvoice> {
  return await snapFetch<SnapInvoice>(
    `/v1/invoices/${encodeURIComponent(id)}`,
    { method: "GET" },
  );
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
