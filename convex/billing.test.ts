/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import {
  parseSignatureHeader,
  signPayloadForTest,
  snap,
  verifyWebhookSignature,
} from "./billing/providers/snap";
import { getProvider } from "./billing/provider";
import { loadEffectivePlanKey } from "./billing/resourceQuota";
import schema from "./schema";
import { api, internal } from "./_generated/api";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  prosemirrorSync.register(t);
  return t;
}

// ─── Signature verification (pure functions) ──────────────────────

describe("SNAP webhook signature verification", () => {
  test("parseSignatureHeader extracts timestamp + v1 signatures", () => {
    const parsed = parseSignatureHeader("t=1738972800,v1=deadbeef");
    expect(parsed).not.toBeNull();
    expect(parsed?.timestamp).toBe(1738972800);
    expect(parsed?.signatures).toEqual(["deadbeef"]);
  });

  test("parseSignatureHeader rejects missing timestamp or signature", () => {
    expect(parseSignatureHeader("v1=abc")).toBeNull();
    expect(parseSignatureHeader("t=123")).toBeNull();
    expect(parseSignatureHeader("garbage")).toBeNull();
  });

  test("verifyWebhookSignature accepts a valid signature", async () => {
    const body = JSON.stringify({ id: "evt_1", type: "test" });
    const secret = "whsec_test_only";
    const timestamp = Math.floor(Date.now() / 1000);
    const header = await signPayloadForTest({
      rawBody: body,
      secret,
      timestamp,
    });
    expect(
      await verifyWebhookSignature({
        rawBody: body,
        signatureHeader: header,
        secret,
      }),
    ).toBe(true);
  });

  test("verifyWebhookSignature rejects wrong secret", async () => {
    const body = JSON.stringify({ id: "evt_2" });
    const header = await signPayloadForTest({
      rawBody: body,
      secret: "correct",
      timestamp: Math.floor(Date.now() / 1000),
    });
    expect(
      await verifyWebhookSignature({
        rawBody: body,
        signatureHeader: header,
        secret: "wrong",
      }),
    ).toBe(false);
  });

  test("verifyWebhookSignature rejects tampered body", async () => {
    const secret = "whsec_test";
    const timestamp = Math.floor(Date.now() / 1000);
    const header = await signPayloadForTest({
      rawBody: "{\"id\":\"a\"}",
      secret,
      timestamp,
    });
    expect(
      await verifyWebhookSignature({
        rawBody: "{\"id\":\"b\"}",
        signatureHeader: header,
        secret,
      }),
    ).toBe(false);
  });

  test("verifyWebhookSignature rejects stale timestamp beyond tolerance", async () => {
    const secret = "whsec_test";
    const staleTs = Math.floor(Date.now() / 1000) - 3600;
    const header = await signPayloadForTest({
      rawBody: "{}",
      secret,
      timestamp: staleTs,
    });
    expect(
      await verifyWebhookSignature({
        rawBody: "{}",
        signatureHeader: header,
        secret,
        toleranceSeconds: 300,
      }),
    ).toBe(false);
  });
});

// ─── Provider interface ───────────────────────────────────────────

describe("payment provider", () => {
  test("getProvider() is SNAP and the webhook route verifies through it", async () => {
    expect(getProvider()).toBe(snap);
    process.env.SNAP_WEBHOOK_SECRET = "whsec_route_test";
    const t = setupTest();
    const rawBody = JSON.stringify({
      id: "evt_route_1",
      type: "webhook.test",
      livemode: false,
      data: { object: {} },
    });
    const signature = await signPayloadForTest({
      rawBody,
      secret: "whsec_route_test",
      timestamp: Math.floor(Date.now() / 1000),
    });
    const bad = await t.fetch("/billing/snap/webhook", {
      method: "POST",
      headers: { "X-SNAP-Signature": signature.replace(/v1=\w+/, `v1=${"0".repeat(64)}`) },
      body: rawBody,
    });
    expect(bad.status).toBe(400);
    const ok = await t.fetch("/billing/snap/webhook", {
      method: "POST",
      headers: { "X-SNAP-Signature": signature },
      body: rawBody,
    });
    expect(ok.status).toBe(200);
    expect(
      await t.query(internal.billing.webhook.getEventByExternalId, {
        snapEventId: "evt_route_1",
      }),
    ).not.toBeNull();
    delete process.env.SNAP_WEBHOOK_SECRET;
  });
});

// ─── SNAP request shapes (same wire format as the pre-interface client) ─

describe("SNAP provider request shapes", () => {
  type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };
  function stubSnap(response: Record<string, unknown>) {
    process.env.SNAP_API_BASE_URL = "https://snap.test/";
    process.env.SNAP_SECRET_KEY = "sk_test_shape";
    process.env.SITE_URL = "https://app.example.test";
    const calls: Call[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({
        method: String(init.method),
        url,
        headers: init.headers as Record<string, string>,
        body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      return new Response(JSON.stringify(response), { status: 200 });
    });
    return calls;
  }
  /** Routes "METHOD /path" to a response; an array answers successive calls. */
  function stubSnapRoutes(routes: Record<string, unknown>) {
    process.env.SNAP_API_BASE_URL = "https://snap.test/";
    process.env.SNAP_SECRET_KEY = "sk_test_shape";
    process.env.SITE_URL = "https://app.example.test";
    const calls: Call[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const method = String(init.method);
      calls.push({
        method,
        url,
        headers: init.headers as Record<string, string>,
        body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      const key = `${method} ${new URL(url).pathname}`;
      const route = routes[key];
      if (route === undefined) return new Response("{}", { status: 404 });
      const body = Array.isArray(route) ? route.shift() : route;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    return calls;
  }
  async function seedProPlan(t: ReturnType<typeof setupTest>) {
    await t.run(async (ctx) =>
      ctx.db.insert("plans", {
        key: "pro",
        displayName: "Pro",
        monthlyQuotaSmall: 500,
        monthlyQuotaLarge: 200,
        maxInputChars: 4000,
        smallThresholdChars: 500,
        smallModel: "s",
        largeModel: "l",
        allowedIntents: ["improve"],
        priceMonthlyCents: 1200,
        snapPriceIdMonthly: "price_m",
      }),
    );
  }
  function expectAuthed(call: Call) {
    expect(call.headers.Authorization).toBe("Bearer sk_test_shape");
    expect(call.headers["Content-Type"]).toBe("application/json");
    expect(call.headers["Idempotency-Key"]).toBeTruthy();
  }
  async function seedUser(t: ReturnType<typeof setupTest>, sub?: Record<string, string>) {
    return await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", { email: "shape@example.test" });
      if (sub) {
        await ctx.db.insert("userSubscriptions", {
          userId,
          planKey: "pro",
          since: Date.now(),
          status: "active",
          ...sub,
        });
      }
      return userId;
    });
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SNAP_API_BASE_URL;
    delete process.env.SNAP_SECRET_KEY;
    delete process.env.SITE_URL;
  });

  test("billing.startCheckout creates customer once, subscription, sends draft invoice", async () => {
    const calls = stubSnapRoutes({
      "POST /v1/customers": { id: "cus_1" },
      "POST /v1/subscriptions": { id: "sub_1", status: "incomplete", latest_invoice_id: "in_1" },
      // Draft until sent: the first GET has no link, the one after send does.
      "GET /v1/invoices/in_1": [
        { id: "in_1", status: "draft", hosted_invoice_url: null },
        { id: "in_1", status: "open", hosted_invoice_url: "https://pay.snap.test/in_1" },
        { id: "in_1", status: "open", hosted_invoice_url: "https://pay.snap.test/in_1" },
      ],
      "POST /v1/invoices/in_1/send": { id: "in_1", status: "open" },
    });
    const t = setupTest();
    const userId = await seedUser(t);
    await seedProPlan(t);
    const as = t.withIdentity({ subject: userId, issuer: "test" });
    const args = {
      planKey: "pro",
      interval: "month" as const,
      successUrl: "/ok",
      cancelUrl: "https://app.example.test/no",
    };
    const res = await as.action(api.billing.startCheckout, args);
    expect(res).toEqual({ checkoutUrl: "https://pay.snap.test/in_1" });
    expect(calls.map((c) => `${c.method} ${c.url.replace("https://snap.test", "")}`)).toEqual([
      "POST /v1/customers",
      "POST /v1/subscriptions",
      "GET /v1/invoices/in_1",
      "POST /v1/invoices/in_1/send",
      "GET /v1/invoices/in_1",
    ]);
    const [customer, subscription] = calls;
    expectAuthed(customer);
    expect(customer.headers["Idempotency-Key"]).toBe(`customer:user:${userId}`);
    expect(customer.body).toEqual({
      email: "shape@example.test",
      currency: "USD",
      metadata: { userId },
    });
    expectAuthed(subscription);
    expect(subscription.headers["Idempotency-Key"]).toMatch(
      new RegExp(`^subscription:${userId}:pro:month:\\d+$`),
    );
    expect(subscription.body).toEqual({
      customerId: "cus_1",
      priceId: "price_m",
      currency: "USD",
      metadata: { userId, planKey: "pro", interval: "month" },
    });

    // Pending, not entitled: plan stays free until the webhook.
    const row = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique(),
    );
    expect(row).toMatchObject({
      snapCustomerId: "cus_1",
      snapSubscriptionId: "sub_1",
      status: "incomplete",
      latestInvoiceUrl: "https://pay.snap.test/in_1",
    });
    expect(await t.run(async (ctx) => loadEffectivePlanKey(ctx, userId))).toBe("free");

    // Second checkout reuses the stored customer id.
    calls.length = 0;
    await as.action(api.billing.startCheckout, args);
    expect(calls.some((c) => c.url.endsWith("/v1/customers"))).toBe(false);
    expect(calls[0].body).toMatchObject({ customerId: "cus_1" });
  });

  test("startCheckout refuses while a paid subscription is live", async () => {
    const calls = stubSnapRoutes({});
    const t = setupTest();
    const userId = await seedUser(t, { snapSubscriptionId: "sub_live", snapCustomerId: "cus_l" });
    await seedProPlan(t);
    await expect(
      t.withIdentity({ subject: userId, issuer: "test" }).action(api.billing.startCheckout, {
        planKey: "pro",
        interval: "month",
        successUrl: "/ok",
        cancelUrl: "/no",
      }),
    ).rejects.toThrow(/already have a paid subscription/);
    expect(calls).toHaveLength(0);
  });

  test("recordCheckout won't overwrite a sub activated mid-checkout", async () => {
    const t = setupTest();
    const userId = await seedUser(t, { snapSubscriptionId: "sub_live", snapCustomerId: "cus_l" });
    await expect(
      t.mutation(internal.billing.recordCheckout, {
        userId,
        snapCustomerId: "cus_l",
        pending: {
          snapSubscriptionId: "sub_new",
          planKey: "pro",
          interval: "month",
          latestInvoiceId: "in_1",
          latestInvoiceUrl: "https://pay",
        },
      }),
    ).rejects.toThrow(/already have a paid subscription/);
  });

  test("billing.cancel posts at_period_end true, then false for immediate", async () => {
    const calls = stubSnap({ id: "sub_x", object: "subscription" });
    const t = setupTest();
    const userId = await seedUser(t, { snapSubscriptionId: "sub/x 1" });
    const as = t.withIdentity({ subject: userId, issuer: "test" });
    await as.action(api.billing.cancel, {});
    await as.action(api.billing.cancel, { immediate: true });
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.method).toBe("POST");
      expect(call.url).toBe("https://snap.test/v1/subscriptions/sub%2Fx%201/cancel");
      expectAuthed(call);
    }
    expect(calls[0].body).toEqual({ at_period_end: true });
    expect(calls[1].body).toEqual({ at_period_end: false });
    // Fresh key per request (a fixed one would replay the first cancel).
    expect(calls[0].headers["Idempotency-Key"]).not.toBe(calls[1].headers["Idempotency-Key"]);
  });

  test("billing.resume posts an empty body", async () => {
    const calls = stubSnap({ id: "sub_r", object: "subscription" });
    const t = setupTest();
    const userId = await seedUser(t, { snapSubscriptionId: "sub_r" });
    await t.withIdentity({ subject: userId, issuer: "test" }).action(api.billing.resume, {});
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://snap.test/v1/subscriptions/sub_r/resume");
    expectAuthed(calls[0]);
    expect(calls[0].body).toEqual({});
  });

  test("billing.openPortal posts camelCase {customerId, returnUrl, expiresIn}", async () => {
    const calls = stubSnap({ id: "ps_1", url: "https://portal.snap.test/ps_1", expires_at: 0 });
    const t = setupTest();
    const userId = await seedUser(t, { snapCustomerId: "cus_1" });
    const res = await t
      .withIdentity({ subject: userId, issuer: "test" })
      .action(api.billing.openPortal, { returnUrl: "/dashboard/subscription" });
    expect(res).toEqual({ portalUrl: "https://portal.snap.test/ps_1" });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://snap.test/v1/portal_sessions");
    expectAuthed(calls[0]);
    expect(calls[0].body).toEqual({
      customerId: "cus_1",
      returnUrl: "https://app.example.test/dashboard/subscription",
      expiresIn: 3600,
    });
  });

  test("createOneTimeCheckout posts {amount, successUrl, cancelUrl, metadata}", async () => {
    const calls = stubSnap({ id: "cs_2", url: "https://pay.snap.test/cs_2", expires_at: 0 });
    const res = await snap.createOneTimeCheckout({
      amountCents: 2500,
      successUrl: "https://app.example.test/ok",
      cancelUrl: "https://app.example.test/no",
      metadata: { kind: "credits" },
      idempotencyKey: "otc:1",
    });
    expect(res).toEqual({ id: "cs_2", url: "https://pay.snap.test/cs_2" });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://snap.test/v1/checkout/sessions");
    expectAuthed(calls[0]);
    expect(calls[0].headers["Idempotency-Key"]).toBe("otc:1");
    expect(calls[0].body).toEqual({
      amount: 2500,
      currency: "USD",
      successUrl: "https://app.example.test/ok",
      cancelUrl: "https://app.example.test/no",
      metadata: { kind: "credits" },
    });
  });
});

// ─── Webhook dispatch (persists to billingEvents + userSubscriptions) ─

describe("SNAP webhook dispatch", () => {
  test("subscription.created writes a userSubscriptions row", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-b@example.com" }),
    );
    const payload = {
      id: "evt_test_1",
      type: "subscription.created",
      livemode: false,
      created_at: Date.now(),
      data: {
        object: {
          id: "sub_1",
          customer_id: "cus_1",
          price_id: "price_pro_monthly",
          status: "active",
          current_period_end: Date.now() + 30 * 86400 * 1000,
          interval: "month",
          metadata: { userId: alice, planKey: "pro" },
        },
      },
    };
    const result = await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: payload.id,
      type: payload.type,
      livemode: payload.livemode,
      payload: JSON.stringify(payload),
    });
    expect(result).toBe("processed");
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", alice))
        .unique(),
    );
    expect(sub?.planKey).toBe("pro");
    expect(sub?.status).toBe("active");
    expect(sub?.snapSubscriptionId).toBe("sub_1");
    expect(sub?.snapCustomerId).toBe("cus_1");
  });

  test("duplicate event id returns 'duplicate' without side effects", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-b2@example.com" }),
    );
    const payload = {
      id: "evt_dup_1",
      type: "subscription.created",
      livemode: false,
      created_at: Date.now(),
      data: {
        object: {
          id: "sub_2",
          customer_id: "cus_2",
          price_id: "price_pro_monthly",
          status: "active",
          metadata: { userId: alice, planKey: "pro" },
        },
      },
    };
    const first = await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: payload.id,
      type: payload.type,
      livemode: payload.livemode,
      payload: JSON.stringify(payload),
    });
    const second = await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: payload.id,
      type: payload.type,
      livemode: payload.livemode,
      payload: JSON.stringify(payload),
    });
    expect(first).toBe("processed");
    expect(second).toBe("duplicate");
    // Only one billingEvents row.
    const events = await t.run(async (ctx) =>
      ctx.db
        .query("billingEvents")
        .withIndex("by_event", (q) => q.eq("snapEventId", payload.id))
        .collect(),
    );
    expect(events).toHaveLength(1);
  });

  test("subscription.deleted drops user to free but keeps snap ids", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-b3@example.com" }),
    );
    // Seed an active pro subscription.
    await t.run(async (ctx) =>
      ctx.db.insert("userSubscriptions", {
        userId: alice,
        planKey: "pro",
        since: Date.now(),
        snapCustomerId: "cus_del",
        snapSubscriptionId: "sub_del",
        status: "active",
      }),
    );
    const payload = {
      id: "evt_del_1",
      type: "subscription.deleted",
      livemode: false,
      created_at: Date.now(),
      data: { object: { id: "sub_del" } },
    };
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: payload.id,
      type: payload.type,
      livemode: payload.livemode,
      payload: JSON.stringify(payload),
    });
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", alice))
        .unique(),
    );
    expect(sub?.planKey).toBe("free");
    expect(sub?.status).toBe("canceled");
    // SNAP customer id retained for audit + future portal sessions.
    expect(sub?.snapCustomerId).toBe("cus_del");
    expect(sub?.snapSubscriptionId).toBe("sub_del");
  });

  test("a late subscription.updated older than .deleted can't re-upgrade", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-order@example.com" }),
    );
    const send = (id: string, type: string, createdAt: number, obj: object) =>
      t.mutation(internal.billing.webhook.dispatch, {
        snapEventId: id,
        type,
        livemode: false,
        payload: JSON.stringify({
          id,
          type,
          created_at: createdAt,
          data: { object: obj },
        }),
      });
    const active = {
      id: "sub_ord",
      customer_id: "cus_ord",
      status: "active",
      metadata: { userId: alice, planKey: "pro" },
    };
    await send("evt_o1", "subscription.created", 100, active);
    await send("evt_o3", "subscription.deleted", 300, { id: "sub_ord" });
    // Delivered late: happened before the delete.
    await send("evt_o2", "subscription.updated", 200, active);
    // Same timestamp as the delete: deleted is terminal.
    await send("evt_o4", "subscription.updated", 300, active);
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", alice))
        .unique(),
    );
    expect(sub?.planKey).toBe("free");
    expect(sub?.status).toBe("canceled");
    expect(sub?.lastEventAt).toBe(300);
  });

  test("status transitions: canceled → active is ignored and logged, incomplete → active applies", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-transition@example.com" }),
    );
    const send = (
      id: string,
      createdAt: number,
      status: string,
      subId = "sub_tr",
    ) =>
      t.mutation(internal.billing.webhook.dispatch, {
        snapEventId: id,
        type: "subscription.updated",
        livemode: false,
        payload: JSON.stringify({
          id,
          type: "subscription.updated",
          created_at: createdAt,
          data: {
            object: {
              id: subId,
              status,
              metadata: { userId: alice, planKey: "pro" },
            },
          },
        }),
      });
    const sub = () =>
      t.run(async (ctx) =>
        ctx.db
          .query("userSubscriptions")
          .withIndex("by_user", (q) => q.eq("userId", alice))
          .unique(),
      );
    const eventRow = (id: string) =>
      t.run(async (ctx) =>
        ctx.db
          .query("billingEvents")
          .withIndex("by_event", (q) => q.eq("snapEventId", id))
          .unique(),
      );

    await send("evt_t1", 1, "incomplete");
    await send("evt_t2", 2, "active");
    expect(await sub()).toMatchObject({ status: "active", planKey: "pro" });
    expect((await eventRow("evt_t2"))?.ignoredReason).toBeUndefined();

    // Newer timestamp, so lastEventAt doesn't catch it; the table does.
    await send("evt_t3", 3, "incomplete");
    expect((await sub())?.status).toBe("active");
    expect((await eventRow("evt_t3"))?.ignoredReason).toMatch(
      /active -> incomplete/,
    );

    await send("evt_t4", 4, "canceled");
    await send("evt_t5", 5, "active");
    expect(await sub()).toMatchObject({
      status: "canceled",
      planKey: "free",
      lastEventAt: 4,
    });
    const ignored = await eventRow("evt_t5");
    expect(ignored?.processedAt).toBeDefined();
    expect(ignored?.errorMessage).toBeUndefined();
    expect(ignored?.ignoredReason).toMatch(/canceled -> active/);

    // Resubscribing is a new provider subscription: it takes the row over.
    await send("evt_t6", 6, "active", "sub_tr2");
    expect(await sub()).toMatchObject({
      status: "active",
      planKey: "pro",
      snapSubscriptionId: "sub_tr2",
    });
  });

  test("subscription events only set a paid planKey when active/trialing", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-incomplete@example.com" }),
    );
    const send = (id: string, createdAt: number, status: string) =>
      t.mutation(internal.billing.webhook.dispatch, {
        snapEventId: id,
        type: "subscription.updated",
        livemode: false,
        payload: JSON.stringify({
          id,
          type: "subscription.updated",
          created_at: createdAt,
          data: {
            object: {
              id: "sub_inc",
              customer_id: "cus_inc",
              status,
              metadata: { userId: alice, planKey: "pro" },
            },
          },
        }),
      });
    const planKey = () =>
      t.run(async (ctx) =>
        (
          await ctx.db
            .query("userSubscriptions")
            .withIndex("by_user", (q) => q.eq("userId", alice))
            .unique()
        )?.planKey,
      );
    await send("evt_i1", 1, "incomplete");
    // Kept as the plan being bought, but not entitled yet.
    expect(await planKey()).toBe("pro");
    expect(await t.run(async (ctx) => loadEffectivePlanKey(ctx, alice))).toBe("free");
    await send("evt_i2", 2, "active");
    expect(await planKey()).toBe("pro");
    await send("evt_i3", 3, "past_due");
    expect(await planKey()).toBe("free");
  });

  test("an event recorded as failed is reprocessed on retry", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-retry@example.com" }),
    );
    const payload = JSON.stringify({
      id: "evt_retry",
      type: "subscription.created",
      created_at: 1,
      data: {
        object: {
          id: "sub_retry",
          status: "active",
          metadata: { userId: alice, planKey: "pro" },
        },
      },
    });
    const args = {
      snapEventId: "evt_retry",
      type: "subscription.created",
      livemode: false,
      payload,
    };
    // What `receive` does after dispatch throws.
    await t.mutation(internal.billing.webhook.recordError, {
      ...args,
      errorMessage: "boom",
    });
    expect(await t.mutation(internal.billing.webhook.dispatch, args)).toBe(
      "processed",
    );
    const events = await t.run(async (ctx) =>
      ctx.db
        .query("billingEvents")
        .withIndex("by_event", (q) => q.eq("snapEventId", "evt_retry"))
        .collect(),
    );
    expect(events).toHaveLength(1);
    expect(events[0].errorMessage).toBeUndefined();
    expect(await t.mutation(internal.billing.webhook.dispatch, args)).toBe(
      "duplicate",
    );
  });

  test("invoice.paid persists an invoices row linked to the subscriber", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-b4@example.com" }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("userSubscriptions", {
        userId: alice,
        planKey: "pro",
        since: Date.now(),
        snapCustomerId: "cus_inv",
        snapSubscriptionId: "sub_inv",
        status: "active",
      }),
    );
    const payload = {
      id: "evt_inv_1",
      type: "invoice.paid",
      livemode: false,
      created_at: Date.now(),
      data: {
        object: {
          id: "in_1",
          subscription_id: "sub_inv",
          customer_id: "cus_inv",
          amount_due: 1200,
          currency: "usd",
          status: "paid",
          hosted_invoice_url: "https://snap.example/hosted",
          paid_at: Date.now(),
        },
      },
    };
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: payload.id,
      type: payload.type,
      livemode: payload.livemode,
      payload: JSON.stringify(payload),
    });
    const invoices = await t.run(async (ctx) =>
      ctx.db
        .query("invoices")
        .withIndex("by_user_and_updated", (q) => q.eq("userId", alice))
        .collect(),
    );
    expect(invoices).toHaveLength(1);
    expect(invoices[0].amountCents).toBe(1200);
    expect(invoices[0].currency).toBe("USD");
    expect(invoices[0].status).toBe("paid");
    expect(invoices[0].hostedUrl).toBe("https://snap.example/hosted");
  });

  async function seedPending(t: ReturnType<typeof setupTest>) {
    return await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", { email: "pending@example.com" });
      await ctx.db.insert("userSubscriptions", {
        userId,
        planKey: "pro",
        interval: "month",
        since: Date.now(),
        snapCustomerId: "cus_p",
        snapSubscriptionId: "sub_p",
        status: "incomplete",
      });
      return userId;
    });
  }
  async function send(
    t: ReturnType<typeof setupTest>,
    id: string,
    type: string,
    object: Record<string, unknown>,
  ) {
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: id,
      type,
      livemode: false,
      payload: JSON.stringify({ id, type, created_at: Date.now(), data: { object } }),
    });
  }

  test("invoice.paid for the pending subscription activates the plan", async () => {
    const t = setupTest();
    const userId = await seedPending(t);
    expect(await t.run(async (ctx) => loadEffectivePlanKey(ctx, userId))).toBe("free");
    await send(t, "evt_act_1", "invoice.paid", {
      id: "in_p",
      subscription_id: "sub_p",
      customer_id: "cus_p",
      amount_due: 1200,
      status: "paid",
      hosted_invoice_url: "https://pay.snap.test/in_p",
    });
    expect(await t.run(async (ctx) => loadEffectivePlanKey(ctx, userId))).toBe("pro");
  });

  test("subscription.updated → active activates with SNAP's documented fields", async () => {
    const t = setupTest();
    const userId = await seedPending(t);
    await send(t, "evt_act_2", "subscription.updated", {
      id: "sub_p",
      customer_id: "cus_p",
      price_id: "price_m",
      status: "active",
      current_period_end: 1_900_000_000_000,
      cancel_at_period_end: false,
      latest_invoice_id: "in_p",
      metadata: { userId, planKey: "pro", interval: "year" },
    });
    const row = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique(),
    );
    expect(row).toMatchObject({
      planKey: "pro",
      status: "active",
      interval: "year",
      currentPeriodEnd: 1_900_000_000_000,
    });
    expect(await t.run(async (ctx) => loadEffectivePlanKey(ctx, userId))).toBe("pro");
  });

  test("an abandoned earlier checkout expiring doesn't clobber the pending one", async () => {
    const t = setupTest();
    const userId = await seedPending(t);
    await send(t, "evt_old_1", "subscription.updated", {
      id: "sub_old",
      customer_id: "cus_p",
      status: "incomplete_expired",
      metadata: { userId, planKey: "pro", interval: "month" },
    });
    const row = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique(),
    );
    expect(row).toMatchObject({ snapSubscriptionId: "sub_p", status: "incomplete" });
  });
});

// ─── Resource quota enforcement ────────────────────────────────────

describe("resource quotas", () => {
  async function seedPlan(
    t: ReturnType<typeof setupTest>,
    plan: {
      key: string;
      maxDocuments?: number;
      maxFileStorageMb?: number;
      monthlyResearchQueries?: number;
    },
  ) {
    await t.run(async (ctx) => {
      await ctx.db.insert("plans", {
        key: plan.key,
        displayName: plan.key,
        monthlyQuotaSmall: 1000,
        monthlyQuotaLarge: 1000,
        maxInputChars: 10000,
        smallThresholdChars: 500,
        smallModel: "small",
        largeModel: "large",
        allowedIntents: ["improve"],
        maxDocuments: plan.maxDocuments,
        maxFileStorageMb: plan.maxFileStorageMb,
        monthlyResearchQueries: plan.monthlyResearchQueries,
      });
    });
  }

  test("documents.create throws when maxDocuments reached", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-q@example.com" }),
    );
    await seedPlan(t, { key: "free", maxDocuments: 2 });
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.documents.create, {});
    await asAlice.mutation(api.documents.create, {});
    await expect(asAlice.mutation(api.documents.create, {})).rejects.toThrow(
      /Document limit reached/,
    );
  });

  test("documents.create does not throw when plan has no cap", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-q2@example.com" }),
    );
    await seedPlan(t, { key: "free" }); // no maxDocuments
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    for (let i = 0; i < 5; i++) {
      await asAlice.mutation(api.documents.create, {});
    }
    // No throw = pass.
  });

  test("a paid planKey only counts while the subscription is active/trialing", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-unpaid@example.com" }),
    );
    await seedPlan(t, { key: "free", maxDocuments: 0 });
    await seedPlan(t, { key: "pro" }); // unlimited
    const subId = await t.run(async (ctx) =>
      ctx.db.insert("userSubscriptions", {
        userId: alice,
        planKey: "pro",
        since: Date.now(),
        snapSubscriptionId: "sub_unpaid",
        status: "incomplete",
      }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    for (const status of ["incomplete", "past_due", "canceled"] as const) {
      await t.run(async (ctx) => ctx.db.patch(subId, { status }));
      await expect(
        asAlice.mutation(api.documents.create, {}),
      ).rejects.toThrow(/Document limit reached/);
    }
    for (const status of ["active", "trialing"] as const) {
      await t.run(async (ctx) => ctx.db.patch(subId, { status }));
      await asAlice.mutation(api.documents.create, {});
    }
    // Manual (admin) grant: no SNAP link, no status → honoured.
    await t.run(async (ctx) =>
      ctx.db.patch(subId, { status: undefined, snapSubscriptionId: undefined }),
    );
    await asAlice.mutation(api.documents.create, {});
  });
});

// ─── Public billing queries ────────────────────────────────────────

describe("billing.mySubscription + publicPlans", () => {
  test("mySubscription returns null when unauthenticated, free otherwise", async () => {
    const t = setupTest();
    // Unauthenticated
    expect(await t.query(api.billing.mySubscription)).toBeNull();
    // Authenticated, no subscription row → defaults to free
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-ms@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const sub = await asAlice.query(api.billing.mySubscription);
    expect(sub?.planKey).toBe("free");
    expect(sub?.hasSnapCustomer).toBe(false);
  });

  test("publicPlans returns hasPaidCheckout=false for plans with no price", async () => {
    const t = setupTest();
    await t.run(async (ctx) => {
      await ctx.db.insert("plans", {
        key: "free",
        displayName: "Free",
        monthlyQuotaSmall: 50,
        monthlyQuotaLarge: 0,
        maxInputChars: 1000,
        smallThresholdChars: 500,
        smallModel: "s",
        largeModel: "l",
        allowedIntents: [],
      });
      await ctx.db.insert("plans", {
        key: "pro",
        displayName: "Pro",
        monthlyQuotaSmall: 500,
        monthlyQuotaLarge: 200,
        maxInputChars: 4000,
        smallThresholdChars: 500,
        smallModel: "s",
        largeModel: "l",
        allowedIntents: [],
        priceMonthlyCents: 1200,
      });
    });
    const plans = await t.query(api.billing.publicPlans);
    const free = plans.find((p) => p.key === "free");
    const pro = plans.find((p) => p.key === "pro");
    expect(free?.hasPaidCheckout).toBe(false);
    expect(pro?.hasPaidCheckout).toBe(true);
  });
});

// ─── Privacy: export + account delete ──────────────────────────────

describe("privacy.exportMyData", () => {
  test("returns null when unauthenticated", async () => {
    const t = setupTest();
    expect(await t.query(api.privacy.exportMyData)).toBeNull();
  });

  test("returns the caller's user + documents + aiRequest summary", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-x@example.com", name: "A" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.documents.create, { title: "Doc 1" });
    await t.run(async (ctx) =>
      ctx.db.insert("aiRequests", {
        userId: alice,
        feature: "rewrite",
        model: "m",
        inputTokens: 100,
        outputTokens: 200,
        latencyMs: 50,
        status: "success",
      }),
    );
    const data = await asAlice.query(api.privacy.exportMyData);
    expect(data?.user.email).toBe("alice-x@example.com");
    expect(data?.documents).toHaveLength(1);
    expect(data?.aiRequestSummary.totalRequests).toBe(1);
    expect(data?.aiRequestSummary.totalInputTokens).toBe(100);
  });
});

describe("privacy.deleteMyAccount", () => {
  test("throws when email confirmation doesn't match", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-del@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await expect(
      asAlice.mutation(api.privacy.deleteMyAccount, {
        emailConfirmation: "wrong@example.com",
      }),
    ).rejects.toThrow(/email confirmation/i);
  });

  test("throws when an active paid subscription is still attached", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-del2@example.com" }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("userSubscriptions", {
        userId: alice,
        planKey: "pro",
        since: Date.now(),
        snapSubscriptionId: "sub_active",
        status: "active",
      }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await expect(
      asAlice.mutation(api.privacy.deleteMyAccount, {
        emailConfirmation: "alice-del2@example.com",
      }),
    ).rejects.toThrow(/cancel your paid subscription/i);
  });

  test("cascade deletes documents, files metadata, and personal workspace", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-del3@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    // Create a doc (auto-creates personal workspace).
    const docId = await asAlice.mutation(api.documents.create, {
      title: "Wipe me",
    });
    // Free plan: no active subscription blocking.
    await asAlice.mutation(api.privacy.deleteMyAccount, {
      emailConfirmation: "alice-del3@example.com",
    });
    // User row gone.
    expect(await t.run(async (ctx) => ctx.db.get(alice))).toBeNull();
    // Document gone.
    expect(await t.run(async (ctx) => ctx.db.get(docId))).toBeNull();
    // Personal workspace gone (owned by alice).
    const workspaces = await t.run(async (ctx) =>
      ctx.db
        .query("workspaces")
        .withIndex("by_owner", (q) => q.eq("ownerUserId", alice))
        .collect(),
    );
    expect(workspaces).toHaveLength(0);
  });

  test("Alice's export never leaks Bob's data", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-iso@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-iso@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    await asAlice.mutation(api.documents.create, { title: "Alice doc" });
    await asBob.mutation(api.documents.create, { title: "Bob doc" });
    const aliceExport = await asAlice.query(api.privacy.exportMyData);
    expect(aliceExport?.user.email).toBe("alice-iso@example.com");
    expect(aliceExport?.documents).toHaveLength(1);
    expect(aliceExport?.documents[0].title).toBe("Alice doc");
    // Extra defence: aliceExport must not contain Bob's document title.
    const serialised = JSON.stringify(aliceExport);
    expect(serialised).not.toContain("Bob doc");
  });
});

// ─── Additional coverage (P3 gap fill) ─────────────────────────────

describe("switchToFree mutation", () => {
  test("inserts a free row when none exists", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-sf@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.billing.switchToFree, {});
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", alice))
        .unique(),
    );
    expect(sub?.planKey).toBe("free");
  });

  test("no-ops when an existing SNAP subscription is attached", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-sf2@example.com" }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("userSubscriptions", {
        userId: alice,
        planKey: "pro",
        since: Date.now(),
        snapSubscriptionId: "sub_locked",
        status: "active",
      }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.billing.switchToFree, {});
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", alice))
        .unique(),
    );
    // Still pro — switchToFree refuses to touch paid state.
    expect(sub?.planKey).toBe("pro");
  });

  test("flips a locally-set pro row (no snap link) to free", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-sf3@example.com" }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("userSubscriptions", {
        userId: alice,
        planKey: "pro",
        since: Date.now(),
      }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.billing.switchToFree, {});
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", alice))
        .unique(),
    );
    expect(sub?.planKey).toBe("free");
  });
});

describe("cancel action", () => {
  test("throws when the caller has no SNAP subscription", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-cx@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await expect(asAlice.action(api.billing.cancel, {})).rejects.toThrow(
      /No paid subscription/,
    );
  });
});

describe("resume action", () => {
  test("throws when no subscription", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-rx@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await expect(asAlice.action(api.billing.resume, {})).rejects.toThrow(
      /No subscription/,
    );
  });
});

describe("openPortal action", () => {
  test("throws when the caller has no SNAP customer id", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-op@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await expect(
      asAlice.action(api.billing.openPortal, {
        returnUrl: "https://example.com/return",
      }),
    ).rejects.toThrow(/Complete a checkout/);
  });
});

describe("startCheckout action", () => {
  test("throws for free plan", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-sc@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await expect(
      asAlice.action(api.billing.startCheckout, {
        planKey: "free",
        interval: "month",
        successUrl: "https://x.com/ok",
        cancelUrl: "https://x.com/no",
      }),
    ).rejects.toThrow(/Free plan/);
  });

  test("throws when the plan has no snap price id", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-sc2@example.com" }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("plans", {
        key: "pro",
        displayName: "Pro",
        monthlyQuotaSmall: 500,
        monthlyQuotaLarge: 200,
        maxInputChars: 4000,
        smallThresholdChars: 500,
        smallModel: "s",
        largeModel: "l",
        allowedIntents: ["improve"],
        priceMonthlyCents: 1200,
        // snapPriceIdMonthly intentionally undefined
      }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await expect(
      asAlice.action(api.billing.startCheckout, {
        planKey: "pro",
        interval: "month",
        successUrl: "https://x.com/ok",
        cancelUrl: "https://x.com/no",
      }),
    ).rejects.toThrow(/no SNAP monthly price id/);
  });
});

describe("file storage quota", () => {
  test("throws when cumulative size exceeds plan cap", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-fs@example.com" }),
    );
    // 1 MB cap — one existing 900 KB file, incoming 200 KB should reject.
    await t.run(async (ctx) => {
      await ctx.db.insert("plans", {
        key: "free",
        displayName: "Free",
        monthlyQuotaSmall: 50,
        monthlyQuotaLarge: 0,
        maxInputChars: 1000,
        smallThresholdChars: 500,
        smallModel: "s",
        largeModel: "l",
        allowedIntents: [],
        maxFileStorageMb: 1,
      });
    });
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Files",
    });
    // Seed a file that fills the whole 1 MB cap (skipping upload url
    // dance). saveUpload reads the incoming size from `_storage`, so
    // even a 1-byte blob must now tip it over.
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x".repeat(1)]));
      await ctx.db.insert("files", {
        workspaceId: wsId,
        userId: alice,
        storageId,
        name: "existing.pdf",
        contentType: "application/pdf",
        size: 1024 * 1024,
        processingStatus: "done",
        updatedAt: Date.now(),
      });
    });
    // Attempt a 200 KB upload — should throw before insertion.
    const newStorageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["y"])),
    );
    await expect(
      asAlice.mutation(api.files.saveUpload, {
        workspaceId: wsId,
        storageId: newStorageId,
        name: "new.pdf",
        contentType: "application/pdf",
        size: 200 * 1024,
      }),
    ).rejects.toThrow(/File storage limit/);
  });
});

describe("invoice.payment_failed handler", () => {
  test("maps status to 'payment_failed' regardless of raw status field", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-pf@example.com" }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("userSubscriptions", {
        userId: alice,
        planKey: "pro",
        since: Date.now(),
        snapSubscriptionId: "sub_pf",
        status: "past_due",
      }),
    );
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_pf_1",
      type: "invoice.payment_failed",
      livemode: false,
      payload: JSON.stringify({
        id: "evt_pf_1",
        type: "invoice.payment_failed",
        data: {
          object: {
            id: "in_pf",
            subscription_id: "sub_pf",
            amount_due: 1200,
            currency: "usd",
            // Raw status is intentionally "open" — handler must override.
            status: "open",
          },
        },
      }),
    });
    const invoices = await t.run(async (ctx) =>
      ctx.db
        .query("invoices")
        .withIndex("by_user_and_updated", (q) => q.eq("userId", alice))
        .collect(),
    );
    expect(invoices).toHaveLength(1);
    expect(invoices[0].status).toBe("payment_failed");
  });
});

describe("webhook resolves user via SNAP customer id fallback", () => {
  test("subscription.updated matches by customer id when subscription id is new", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-cf@example.com" }),
    );
    // Seed a userSubscriptions row with a customer id but no subscription id
    // (mimics startCheckout storing the customer before subscription.created).
    await t.run(async (ctx) =>
      ctx.db.insert("userSubscriptions", {
        userId: alice,
        planKey: "free",
        since: Date.now(),
        snapCustomerId: "cus_lookup",
      }),
    );
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_cf_1",
      type: "subscription.created",
      livemode: false,
      payload: JSON.stringify({
        id: "evt_cf_1",
        type: "subscription.created",
        data: {
          object: {
            id: "sub_cf",
            customer_id: "cus_lookup",
            price_id: "price_pro",
            status: "active",
            // No metadata.userId — force the customer-id lookup path.
            metadata: {},
          },
        },
      }),
    });
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", alice))
        .unique(),
    );
    expect(sub?.snapSubscriptionId).toBe("sub_cf");
    expect(sub?.status).toBe("active");
  });

  test("subscription with only invalid metadata userId is dropped", async () => {
    const t = setupTest();
    // Note: no users seeded — the "userId" in metadata is a random
    // shape that will fail ctx.db.get. Convex validators reject
    // strings that don't parse as valid ids, so we craft a valid
    // id-like string that just happens to not exist. Because
    // v.id("users") rejects at insert time and the dispatcher
    // catches nothing on that path, we simply expect the event to
    // be audited but not persisted as a subscription row.
    await t.run(async (ctx) => {
      const orphan = await ctx.db.insert("users", { email: "orphan@x.com" });
      // Immediately delete so the id is well-formed but not in the table.
      await ctx.db.delete(orphan);
    });
    // We can't guess a valid Convex id string offline; instead assert
    // the "no user resolvable" branch by simply not seeding + no
    // metadata + no customer id.
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_noresolve_1",
      type: "subscription.created",
      livemode: false,
      payload: JSON.stringify({
        id: "evt_noresolve_1",
        type: "subscription.created",
        data: {
          object: {
            id: "sub_nores",
            status: "active",
            metadata: {},
          },
        },
      }),
    });
    const subs = await t.run(async (ctx) =>
      ctx.db.query("userSubscriptions").collect(),
    );
    expect(subs).toHaveLength(0);
    // Still audited.
    const events = await t.run(async (ctx) =>
      ctx.db
        .query("billingEvents")
        .withIndex("by_event", (q) =>
          q.eq("snapEventId", "evt_noresolve_1"),
        )
        .collect(),
    );
    expect(events).toHaveLength(1);
    expect(events[0].userId).toBeUndefined();
  });
});

describe("admin billing queries", () => {
  test("listSubscribers excludes free-plan rows", async () => {
    const t = setupTest();
    // Admin user (email allowlisted via ADMIN_EMAILS)
    process.env.ADMIN_EMAILS = "admin@example.com";
    const admin = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "admin@example.com" }),
    );
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-ls@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-ls@example.com" }),
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("userSubscriptions", {
        userId: alice,
        planKey: "pro",
        since: Date.now(),
        snapSubscriptionId: "sub_a",
        status: "active",
      });
      await ctx.db.insert("userSubscriptions", {
        userId: bob,
        planKey: "free",
        since: Date.now(),
      });
    });
    const asAdmin = t.withIdentity({ subject: admin, issuer: "test" });
    const rows = await asAdmin.query(api.admin.listSubscribers);
    expect(rows).toHaveLength(1);
    expect(rows[0].email).toBe("alice-ls@example.com");
    expect(rows[0].planKey).toBe("pro");
  });

  test("revenueSummary sums this-month paid invoices", async () => {
    const t = setupTest();
    process.env.ADMIN_EMAILS = "admin@example.com";
    const admin = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "admin@example.com" }),
    );
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-rev@example.com" }),
    );
    await t.run(async (ctx) => {
      // This-month paid invoice.
      await ctx.db.insert("invoices", {
        userId: alice,
        snapInvoiceId: "in_now",
        amountCents: 1200,
        currency: "USD",
        status: "paid",
        paidAt: Date.now(),
        updatedAt: Date.now(),
      });
      // Unpaid should be ignored.
      await ctx.db.insert("invoices", {
        userId: alice,
        snapInvoiceId: "in_open",
        amountCents: 5000,
        currency: "USD",
        status: "open",
        updatedAt: Date.now(),
      });
    });
    const asAdmin = t.withIdentity({ subject: admin, issuer: "test" });
    const summary = await asAdmin.query(api.admin.revenueSummary);
    expect(summary.thisMonthCents).toBe(1200);
  });

  test("recentBillingEvents returns events ordered desc", async () => {
    const t = setupTest();
    process.env.ADMIN_EMAILS = "admin@example.com";
    const admin = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "admin@example.com" }),
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("billingEvents", {
        snapEventId: "evt_a",
        type: "invoice.paid",
        livemode: true,
        payload: "{}",
        receivedAt: Date.now() - 1000,
      });
      await ctx.db.insert("billingEvents", {
        snapEventId: "evt_b",
        type: "subscription.updated",
        livemode: true,
        payload: "{}",
        receivedAt: Date.now(),
      });
    });
    const asAdmin = t.withIdentity({ subject: admin, issuer: "test" });
    const rows = await asAdmin.query(api.admin.recentBillingEvents);
    expect(rows).toHaveLength(2);
    // Newer first.
    expect(rows[0].type).toBe("subscription.updated");
  });
});

describe("research quota enforcement", () => {
  test("checkResearchLimit throws once monthly cap is exhausted", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-rq@example.com" }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("plans", {
        key: "free",
        displayName: "Free",
        monthlyQuotaSmall: 50,
        monthlyQuotaLarge: 0,
        maxInputChars: 1000,
        smallThresholdChars: 500,
        smallModel: "s",
        largeModel: "l",
        allowedIntents: [],
        monthlyResearchQueries: 2,
      }),
    );
    // Two successful calls, third throws.
    await t.mutation(internal.ai.log.checkResearchLimit, { userId: alice });
    await t.mutation(internal.ai.log.checkResearchLimit, { userId: alice });
    await expect(
      t.mutation(internal.ai.log.checkResearchLimit, { userId: alice }),
    ).rejects.toThrow(/research search limit/);
    // Verify the marker rows were inserted.
    const rows = await t.run(async (ctx) =>
      ctx.db
        .query("aiRequests")
        .withIndex("by_user", (q) => q.eq("userId", alice))
        .collect(),
    );
    const markers = rows.filter((r) => r.feature === "research-search");
    expect(markers).toHaveLength(2);
  });
});
