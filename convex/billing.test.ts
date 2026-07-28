/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import {
  parseSignatureHeader,
  signPayloadForTest,
  verifyWebhookSignature,
} from "./billing/snap";
import schema from "./schema";
import { api, internal } from "./_generated/api";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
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
          hosted_url: "https://snap.example/hosted",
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
});
