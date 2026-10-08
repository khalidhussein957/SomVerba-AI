/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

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

type T = ReturnType<typeof setupTest>;

/** A user on a free plan with 1 standard action/month, no premium. */
async function seed(t: T, credits = 0) {
  return await t.run(async (ctx) => {
    await ctx.db.insert("plans", {
      key: "free",
      displayName: "Free",
      monthlyQuotaSmall: 1,
      monthlyQuotaLarge: 0,
      maxInputChars: 1000,
      smallThresholdChars: 500,
      smallModel: "small-model",
      largeModel: "large-model",
      allowedIntents: ["fix"],
    });
    const userId = await ctx.db.insert("users", { email: "c@example.test" });
    if (credits > 0) {
      await ctx.db.insert("creditBalances", { userId, balance: credits });
    }
    return userId;
  });
}

const balance = (t: T, userId: Id<"users">) =>
  t.run(
    async (ctx) =>
      (
        await ctx.db
          .query("creditBalances")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .unique()
      )?.balance ?? 0,
  );

const gate = (
  t: T,
  userId: Id<"users">,
  opts: { textLength?: number; intent?: "fix" | "rewrite"; requestId?: string } = {},
) =>
  t.mutation(internal.ai.quota.checkAndConsume, {
    userId,
    textLength: opts.textLength ?? 10,
    intent: opts.intent ?? "fix",
    feature: opts.intent ?? "fix",
    requestId: opts.requestId,
  });

describe("spending credits", () => {
  test("falls back to credits once the monthly quota is used up", async () => {
    const t = setupTest();
    const userId = await seed(t);
    expect(await gate(t, userId)).toMatchObject({ paidWith: "quota", creditCost: 0 });
    await expect(gate(t, userId)).rejects.toThrow(/buy AI credits/);

    await t.run((ctx) => ctx.db.insert("creditBalances", { userId, balance: 5 }));
    expect(await gate(t, userId, { requestId: "r1" })).toMatchObject({
      paidWith: "credits",
      creditCost: 1,
      model: "small-model",
    });
    expect(await balance(t, userId)).toBe(4);
    const ledger = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(ledger).toMatchObject([{ delta: -1, reason: "spend", ref: "r1" }]);
  });

  test("an intent outside the plan stays locked even with credits", async () => {
    const t = setupTest();
    const userId = await seed(t, 100);
    await expect(gate(t, userId, { intent: "rewrite" })).rejects.toThrow(
      /isn't on your Free plan/,
    );
    expect(await balance(t, userId)).toBe(100);
  });

  test("a premium action costs 3 credits", async () => {
    const t = setupTest();
    const userId = await seed(t, 10);
    expect(await gate(t, userId, { textLength: 600 })).toMatchObject({
      tier: "large",
      paidWith: "credits",
      creditCost: 3,
    });
    expect(await balance(t, userId)).toBe(7);
  });

  test("refund returns credits, once per request, and leaves the quota alone", async () => {
    const t = setupTest();
    const userId = await seed(t, 10);
    await gate(t, userId, { textLength: 600, requestId: "r2" });
    const args = {
      userId,
      tier: "large" as const,
      paidWith: "credits" as const,
      creditCost: 3,
      requestId: "r2",
    };
    await t.mutation(internal.ai.quota.refund, args);
    await t.mutation(internal.ai.quota.refund, args);
    expect(await balance(t, userId)).toBe(10);
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage).toEqual([]);
  });
});

describe("per-feature credit costs", () => {
  afterEach(() => vi.unstubAllEnvs());

  // Quota used up, so every call below is paid with credits.
  const spend = async (
    t: T,
    userId: Id<"users">,
    feature: string,
    textLength = 10,
    requestId?: string,
  ) =>
    t.mutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength,
      intent: "fix",
      feature,
      requestId,
    });
  const exhausted = async (t: T, credits: number) => {
    const userId = await seed(t, credits);
    await spend(t, userId, "fix"); // the one monthly standard action
    return userId;
  };

  test("defaults apply per feature, × multiplier on the large tier", async () => {
    const t = setupTest();
    const userId = await exhausted(t, 100);
    expect((await spend(t, userId, "grammar")).creditCost).toBe(1);
    expect((await spend(t, userId, "claim-detect")).creditCost).toBe(2);
    expect((await spend(t, userId, "project-outline")).creditCost).toBe(3);
    expect((await spend(t, userId, "claim-detect", 600)).creditCost).toBe(6);
    expect(await balance(t, userId)).toBe(100 - 1 - 2 - 3 - 6);
  });

  test("admin override changes the charge; refund returns it exactly", async () => {
    vi.stubEnv("ADMIN_EMAILS", "boss@example.test");
    const t = setupTest();
    const userId = await exhausted(t, 100);
    const boss = await t.run((ctx) =>
      ctx.db.insert("users", { email: "boss@example.test" }),
    );
    await t
      .withIdentity({ subject: boss, issuer: "test" })
      .mutation(api.admin.updateCreditCost, { feature: "grammar", cost: 7 });
    const gate = await spend(t, userId, "grammar", 600, "r9");
    expect(gate.creditCost).toBe(21);
    expect(await balance(t, userId)).toBe(79);
    await t.mutation(internal.ai.quota.refund, {
      userId,
      tier: gate.tier,
      paidWith: gate.paidWith,
      creditCost: gate.creditCost,
      requestId: "r9",
    });
    expect(await balance(t, userId)).toBe(100);
    const costs = await t.query(api.credits.costs, {});
    expect(costs.features.find((f) => f.feature === "grammar")).toEqual({
      feature: "grammar",
      name: "Grammar check",
      cost: 7,
    });
  });

  test("only admins edit; unknown features and bad costs are rejected", async () => {
    vi.stubEnv("ADMIN_EMAILS", "boss@example.test");
    const t = setupTest();
    const [boss, rando] = await t.run(async (ctx) => [
      await ctx.db.insert("users", { email: "boss@example.test" }),
      await ctx.db.insert("users", { email: "rando@example.test" }),
    ]);
    const edit = (who: Id<"users">, feature: string, cost: number) =>
      t
        .withIdentity({ subject: who, issuer: "test" })
        .mutation(api.admin.updateCreditCost, { feature, cost });
    await expect(edit(rando, "grammar", 5)).rejects.toThrow(/Not authorized/);
    await expect(edit(boss, "grammer", 5)).rejects.toThrow(/Unknown feature/);
    await expect(edit(boss, "grammar", 1001)).rejects.toThrow(/0 to 1000/);
    await expect(edit(boss, "grammar", 1.5)).rejects.toThrow(/0 to 1000/);
    await expect(edit(boss, "grammar", -1)).rejects.toThrow(/0 to 1000/);
    expect(await t.run((ctx) => ctx.db.query("creditCosts").collect())).toEqual([]);
  });

  test("a 0 cost is free past the quota, with no balance and no ledger row", async () => {
    const t = setupTest();
    const userId = await exhausted(t, 0);
    await t.run((ctx) => ctx.db.insert("creditCosts", { feature: "grammar", cost: 0 }));
    expect((await spend(t, userId, "grammar")).creditCost).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("creditLedger").collect())).toEqual([]);
  });
});

const send = (t: T, id: string, type: string, object: Record<string, unknown>) =>
  t.mutation(internal.billing.webhook.dispatch, {
    snapEventId: id,
    type,
    livemode: false,
    payload: JSON.stringify({ id, type, created_at: Date.now(), data: { object } }),
  });

const getOrder = (t: T, orderId: Id<"paymentOrders">) =>
  t.run(async (ctx) => (await ctx.db.get(orderId))!);

describe("credit order webhook", () => {
  const newOrder = async (t: T, userId: Id<"users">, packKey = "credits_500") =>
    (await t.mutation(internal.credits.createOrder, { userId, packKey })).orderId;
  // metadata as buyPack sends it, plus a forged pack claim the webhook
  // must ignore.
  const meta = (orderId: string, userId: string) => ({
    kind: "credit_pack",
    orderId,
    userId,
    packKey: "credits_1000",
    credits: "1000",
  });

  test("grants the order's credits once, across redeliveries and both event types", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const orderId = await newOrder(t, userId);
    const payment = {
      id: "pay_1",
      amount: 800,
      currency: "USD",
      metadata: meta(orderId, userId),
    };
    await send(t, "evt_1", "payment.succeeded", payment);
    await send(t, "evt_1", "payment.succeeded", payment); // redelivery
    await send(t, "evt_2", "payment.succeeded", payment); // new event, same payment
    await send(t, "evt_3", "checkout.session.completed", {
      id: "cs_1",
      amount: 800,
      transaction_id: "pay_1",
      metadata: meta(orderId, userId),
    });
    expect(await balance(t, userId)).toBe(500);
    const ledger = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(ledger).toMatchObject([{ delta: 500, reason: "purchase", ref: orderId }]);
    expect(await getOrder(t, orderId)).toMatchObject({
      status: "paid",
      providerPaymentId: "pay_1",
      paidAt: expect.any(Number),
    });
  });

  test("checkout.session.completed finds the order by checkout id", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const orderId = await newOrder(t, userId);
    await t.mutation(internal.credits.setOrderCheckout, {
      orderId,
      providerCheckoutId: "cs_7",
    });
    await send(t, "evt_1", "checkout.session.completed", {
      id: "cs_7",
      amount: 800,
      transaction_id: "pay_7",
      metadata: { kind: "credit_pack" },
    });
    expect(await balance(t, userId)).toBe(500);
    expect((await getOrder(t, orderId)).status).toBe("paid");
  });

  test("a session without transaction_id, then its payment: one grant, payment id kept", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const orderId = await newOrder(t, userId);
    await send(t, "evt_1", "checkout.session.completed", {
      id: "cs_8",
      amount: 800,
      metadata: meta(orderId, userId),
    });
    await send(t, "evt_2", "payment.succeeded", {
      id: "pay_8",
      amount: 800,
      metadata: meta(orderId, userId),
    });
    expect(await balance(t, userId)).toBe(500);
    expect(await getOrder(t, orderId)).toMatchObject({
      status: "paid",
      providerPaymentId: "pay_8",
    });
  });

  test("a price edit after the order: the order's snapshot counts", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const orderId = await newOrder(t, userId); // 800 cents
    await t.run((ctx) =>
      ctx.db.insert("creditPacks", {
        key: "credits_500",
        credits: 500,
        priceCents: 5000,
        active: true,
      }),
    );
    await send(t, "evt_1", "payment.succeeded", {
      id: "pay_1",
      amount: 800,
      metadata: meta(orderId, userId),
    });
    expect(await balance(t, userId)).toBe(500);
  });

  test("underpaid or wrong currency: failed, no credits; a full payment still fulfils", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const orderId = await newOrder(t, userId);
    await send(t, "evt_1", "payment.succeeded", {
      id: "pay_low",
      amount: 799,
      metadata: meta(orderId, userId),
    });
    expect((await getOrder(t, orderId)).status).toBe("failed");
    await send(t, "evt_2", "payment.succeeded", {
      id: "pay_eur",
      amount: 800,
      currency: "EUR",
      metadata: meta(orderId, userId),
    });
    expect(await balance(t, userId)).toBe(0);
    await send(t, "evt_3", "payment.succeeded", {
      id: "pay_ok",
      amount: 800,
      metadata: meta(orderId, userId),
    });
    expect(await balance(t, userId)).toBe(500);
  });

  test("payment.failed marks a pending order failed", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const orderId = await newOrder(t, userId);
    await send(t, "evt_1", "payment.failed", { id: "pay_x", metadata: meta(orderId, userId) });
    expect((await getOrder(t, orderId)).status).toBe("failed");
    expect(await balance(t, userId)).toBe(0);
  });

  test("unknown, malformed or someone else's order id is ignored", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const other = await t.run((ctx) => ctx.db.insert("users", { email: "o@example.test" }));
    const orderId = await newOrder(t, other);
    const deleted = await newOrder(t, userId, "credits_100");
    await t.run((ctx) => ctx.db.delete(deleted));
    const pay = (id: string, metadata: Record<string, string>) =>
      send(t, `evt_${id}`, "payment.succeeded", { id, amount: 800, metadata });
    await pay("pay_a", meta(orderId, userId)); // other user's order
    await pay("pay_b", meta("not-an-id", userId));
    await pay("pay_c", meta(deleted, userId));
    expect(await balance(t, userId)).toBe(0);
    expect(await balance(t, other)).toBe(0);
    expect((await getOrder(t, orderId)).status).toBe("pending");
  });

  test("expireOrders expires pending orders older than a day", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const [old, fresh] = [await newOrder(t, userId), await newOrder(t, userId, "credits_100")];
    await t.run((ctx) => ctx.db.patch(old, { createdAt: Date.now() - 25 * 3600_000 }));
    await t.mutation(internal.credits.expireOrders, {});
    expect((await getOrder(t, old)).status).toBe("expired");
    expect((await getOrder(t, fresh)).status).toBe("pending");
  });
});

// ponytail: remove with the legacy path in credits.fulfilCreditOrder.
describe("legacy credit pack webhook (no orderId)", () => {
  const meta = (userId: string, packKey = "credits_500", credits = "500") => ({
    kind: "credit_pack",
    userId,
    packKey,
    credits,
  });

  test("grants a pack once per payment", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const payment = { id: "pay_1", amount: 800, status: "succeeded", metadata: meta(userId) };
    await send(t, "evt_1", "payment.succeeded", payment);
    await send(t, "evt_1", "payment.succeeded", payment); // redelivery
    await send(t, "evt_2", "payment.succeeded", payment); // new event, same payment
    await send(t, "evt_3", "checkout.session.completed", {
      id: "cs_1",
      amount: 800,
      status: "completed",
      transaction_id: "pay_1",
      metadata: meta(userId),
    });
    expect(await balance(t, userId)).toBe(500);
    const ledger = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(ledger).toMatchObject([{ delta: 500, reason: "purchase", ref: "pay_1" }]);
  });

  test("ignores unknown packs, mismatched credits and unknown users", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const pay = (id: string, metadata: Record<string, string>) =>
      send(t, `evt_${id}`, "payment.succeeded", { id, amount: 800, metadata });
    await pay("pay_a", meta(userId, "credits_9999", "9999"));
    await pay("pay_b", meta(userId, "credits_500", "5000"));
    await pay("pay_c", meta("not-a-user"));
    expect(await balance(t, userId)).toBe(0);
  });

  test("underpayment is refused; the checkout-time price counts", async () => {
    const t = setupTest();
    const userId = await seed(t);
    const pay = (id: string, amount: number, priceCents?: string) =>
      send(t, `evt_${id}`, "payment.succeeded", {
        id,
        amount,
        metadata: { ...meta(userId), ...(priceCents ? { priceCents } : {}) },
      });
    await pay("pay_low", 799); // pack price 800
    await pay("pay_low_meta", 600, "700");
    expect(await balance(t, userId)).toBe(0);
    await pay("pay_ok", 700, "700"); // price edited to 800 after checkout
    expect(await balance(t, userId)).toBe(500);
  });
});

describe("buyPack", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("creates a pending order, then a checkout naming it; a double click reuses it", async () => {
    vi.stubEnv("SNAP_API_BASE_URL", "https://snap.test/");
    vi.stubEnv("SNAP_SECRET_KEY", "sk_test_credits");
    vi.stubEnv("SITE_URL", "https://app.example.test");
    const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({
        url,
        headers: init.headers as Record<string, string>,
        body: JSON.parse(String(init.body)),
      });
      return new Response(JSON.stringify({ id: "cs_9", url: "https://pay.snap.test/cs_9" }));
    });
    const t = setupTest();
    const userId = await seed(t);
    const buy = (packKey: string) =>
      t.withIdentity({ subject: userId, issuer: "test" }).action(api.credits.buyPack, { packKey });
    expect(await buy("credits_100")).toEqual({ checkoutUrl: "https://pay.snap.test/cs_9" });
    const orders = await t.run((ctx) => ctx.db.query("paymentOrders").collect());
    expect(orders).toMatchObject([
      {
        userId,
        type: "credit_pack",
        packKey: "credits_100",
        productName: "100 AI credits",
        credits: 100,
        amountCents: 200,
        currency: "USD",
        status: "pending",
        provider: "snap",
        providerCheckoutId: "cs_9",
      },
    ]);
    const orderId = orders[0]._id;
    expect(calls[0].url).toBe("https://snap.test/v1/checkout/sessions");
    expect(calls[0].headers["Idempotency-Key"]).toBe(`credit_order:${orderId}`);
    expect(calls[0].body).toEqual({
      amount: 200,
      currency: "USD",
      successUrl: "https://app.example.test/dashboard/subscription?credits=1",
      cancelUrl: "https://app.example.test/dashboard/subscription?cancelled=1",
      metadata: { kind: "credit_pack", orderId, userId },
    });

    await buy("credits_100"); // double click: same order, same key
    expect(calls[1].headers["Idempotency-Key"]).toBe(`credit_order:${orderId}`);
    await buy("credits_500"); // another pack: a new order
    expect(await t.run((ctx) => ctx.db.query("paymentOrders").collect())).toHaveLength(2);
  });

  test("refuses an inactive pack", async () => {
    const t = setupTest();
    const userId = await seed(t);
    await t.run((ctx) =>
      ctx.db.insert("creditPacks", {
        key: "credits_100",
        credits: 100,
        priceCents: 200,
        active: false,
      }),
    );
    await expect(
      t
        .withIdentity({ subject: userId, issuer: "test" })
        .action(api.credits.buyPack, { packKey: "credits_100" }),
    ).rejects.toThrow(/isn't available/);
  });
});

describe("workspace credits (Team plan)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** `seed`'s free user (quota 1, used up below) as an editor of a Team
   *  workspace holding 50 credits, plus a personal workspace + docs. */
  async function seedTeam(t: T) {
    const userId = await seed(t, 10);
    await gate(t, userId); // the one monthly standard action
    return await t.run(async (ctx) => {
      await ctx.db.insert("plans", {
        key: "team",
        displayName: "Team",
        monthlyQuotaSmall: 0,
        monthlyQuotaLarge: 0,
        maxInputChars: 1000,
        smallThresholdChars: 500,
        smallModel: "small-model",
        largeModel: "large-model",
        allowedIntents: ["fix"],
        isTeamPlan: true,
      });
      const admin = await ctx.db.insert("users", { email: "a@example.test", name: "Ada" });
      const outsider = await ctx.db.insert("users", { email: "x@example.test" });
      const ws = await ctx.db.insert("workspaces", { name: "Team", ownerUserId: admin, personal: false });
      const personal = await ctx.db.insert("workspaces", { name: "Mine", ownerUserId: userId, personal: true });
      await ctx.db.insert("workspaceMembers", { workspaceId: ws, userId: admin, role: "admin" });
      await ctx.db.insert("workspaceMembers", { workspaceId: ws, userId, role: "editor" });
      await ctx.db.insert("workspaceMembers", { workspaceId: personal, userId, role: "admin" });
      // Admin grant: no SNAP status, honoured as-is.
      await ctx.db.insert("workspaceSubscriptions", { workspaceId: ws, planKey: "team", since: 0, seatCount: 5 });
      await ctx.db.insert("creditBalances", { workspaceId: ws, balance: 50 });
      const doc = (workspaceId: Id<"workspaces">) =>
        ctx.db.insert("documents", { userId, workspaceId, title: "d", contentJson: "{}", updatedAt: 0 });
      return { userId, admin, outsider, ws, teamDoc: await doc(ws), personalDoc: await doc(personal) };
    });
  }
  const wsBalance = (t: T, ws: Id<"workspaces">) =>
    t.run(
      async (ctx) =>
        (await ctx.db
          .query("creditBalances")
          .withIndex("by_workspace", (q) => q.eq("workspaceId", ws))
          .unique())?.balance ?? 0,
    );
  const spendIn = (t: T, userId: Id<"users">, requestId: string, doc: Id<"documents">) =>
    t.mutation(internal.ai.quota.checkAndConsume, {
      userId,
      textLength: 600,
      intent: "fix",
      feature: "fix",
      requestId,
      documentId: doc,
    });

  test("a member's action in the Team workspace spends workspace credits; a personal doc spends personal ones; refunds go back where they came from", async () => {
    const t = setupTest();
    const { userId, ws, teamDoc, personalDoc } = await seedTeam(t);

    const g1 = await spendIn(t, userId, "w1", teamDoc);
    expect(g1).toMatchObject({ paidWith: "credits", creditCost: 3 });
    expect(await wsBalance(t, ws)).toBe(47);
    expect(await balance(t, userId)).toBe(10);
    const ledger = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(ledger).toMatchObject([
      { workspaceId: ws, actorUserId: userId, delta: -3, reason: "spend", ref: "w1" },
    ]);
    expect(ledger[0].userId).toBeUndefined();

    await spendIn(t, userId, "p1", personalDoc);
    expect(await balance(t, userId)).toBe(7);
    expect(await wsBalance(t, ws)).toBe(47);

    const refund = (requestId: string) =>
      t.mutation(internal.ai.quota.refund, {
        userId,
        tier: "large",
        paidWith: "credits",
        creditCost: 3,
        requestId,
      });
    await refund("w1");
    await refund("w1");
    await refund("p1");
    expect(await wsBalance(t, ws)).toBe(50);
    expect(await balance(t, userId)).toBe(10);
  });

  test("non-members and lapsed Team plans fall back to the user's credits", async () => {
    const t = setupTest();
    const { userId, outsider, ws, teamDoc } = await seedTeam(t);
    await t.run((ctx) => ctx.db.insert("creditBalances", { userId: outsider, balance: 5 }));
    await t.mutation(internal.ai.quota.checkAndConsume, {
      userId: outsider,
      textLength: 600,
      intent: "fix",
      feature: "fix",
      workspaceId: ws,
    });
    expect(await balance(t, outsider)).toBe(2);
    await t.run(async (ctx) => {
      const sub = await ctx.db.query("workspaceSubscriptions").first();
      await ctx.db.patch(sub!._id, { status: "canceled", snapSubscriptionId: "sub_1" });
    });
    await spendIn(t, userId, "r", teamDoc);
    expect(await balance(t, userId)).toBe(7);
    expect(await wsBalance(t, ws)).toBe(50);
  });

  test("workspaceBalance: members read activity with names, no emails; outsiders can't", async () => {
    const t = setupTest();
    const { userId, admin, outsider, ws, teamDoc } = await seedTeam(t);
    await t.run((ctx) => ctx.db.patch(userId, { name: "Bo" }));
    await spendIn(t, userId, "w1", teamDoc);
    const res = await t
      .withIdentity({ subject: admin, issuer: "test" })
      .query(api.credits.workspaceBalance, { workspaceId: ws });
    expect(res).toMatchObject({
      balance: 47,
      isTeam: true,
      recent: [{ delta: -3, reason: "spend", actorName: "Bo" }],
    });
    expect(JSON.stringify(res)).not.toContain("@");
    await expect(
      t
        .withIdentity({ subject: outsider, issuer: "test" })
        .query(api.credits.workspaceBalance, { workspaceId: ws }),
    ).rejects.toThrow(/Not authorized/);
  });

  test("only admins buy for the workspace; the webhook credits the order's workspace", async () => {
    vi.stubEnv("SNAP_API_BASE_URL", "https://snap.test/");
    vi.stubEnv("SNAP_SECRET_KEY", "sk_test_credits");
    vi.stubEnv("SITE_URL", "https://app.example.test");
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ id: "cs_w", url: "https://pay.snap.test/cs_w" })),
    );
    const t = setupTest();
    const { userId, admin, ws } = await seedTeam(t);
    const buy = (who: Id<"users">) =>
      t
        .withIdentity({ subject: who, issuer: "test" })
        .action(api.credits.buyPack, { packKey: "credits_100", workspaceId: ws });
    await expect(buy(userId)).rejects.toThrow(/Requires admin role/);
    await buy(admin);
    const [order] = await t.run((ctx) => ctx.db.query("paymentOrders").collect());
    expect(order).toMatchObject({ userId: admin, workspaceId: ws, status: "pending" });

    // Metadata naming the buyer's personal account changes nothing.
    await send(t, "evt_w", "payment.succeeded", {
      id: "pay_w",
      amount: 200,
      metadata: { kind: "credit_pack", orderId: order._id, userId: admin },
    });
    expect(await wsBalance(t, ws)).toBe(150);
    expect(await balance(t, admin)).toBe(0);
    const purchase = (await t.run((ctx) => ctx.db.query("creditLedger").collect())).find(
      (r) => r.reason === "purchase",
    );
    expect(purchase).toMatchObject({ workspaceId: ws, actorUserId: admin, delta: 100 });
  });
});

describe("admin.updateCreditPack", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("admins edit price/active; others can't", async () => {
    vi.stubEnv("ADMIN_EMAILS", "boss@example.test");
    const t = setupTest();
    const [boss, rando] = await t.run(async (ctx) => [
      await ctx.db.insert("users", { email: "boss@example.test" }),
      await ctx.db.insert("users", { email: "rando@example.test" }),
    ]);
    await expect(
      t
        .withIdentity({ subject: rando, issuer: "test" })
        .mutation(api.admin.updateCreditPack, { key: "credits_100", priceCents: 1 }),
    ).rejects.toThrow(/Not authorized/);

    const asBoss = t.withIdentity({ subject: boss, issuer: "test" });
    await asBoss.mutation(api.admin.updateCreditPack, {
      key: "credits_100",
      priceCents: 250,
    });
    await asBoss.mutation(api.admin.updateCreditPack, {
      key: "credits_1000",
      active: false,
    });
    expect(await t.query(api.credits.packs, {})).toEqual([
      { key: "credits_100", credits: 100, priceCents: 250, active: true },
      { key: "credits_500", credits: 500, priceCents: 800, active: true },
    ]);
  });
});
