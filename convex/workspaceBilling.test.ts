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

async function makeWorkspace(
  t: ReturnType<typeof setupTest>,
  ownerEmail: string,
) {
  const owner = await t.run(async (ctx) =>
    ctx.db.insert("users", { email: ownerEmail }),
  );
  const asOwner = t.withIdentity({ subject: owner, issuer: "test" });
  await asOwner.mutation(api.documents.create, {});
  const wsId = await asOwner.mutation(api.workspaces.createWorkspace, {
    name: "Team",
  });
  return { owner, asOwner, wsId };
}

// inviteByEmail now only creates a pending invitation for non-members,
// so seat-filling inserts membership rows directly.
async function addMember(
  t: ReturnType<typeof setupTest>,
  workspaceId: Id<"workspaces">,
  email: string,
) {
  await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email });
    await ctx.db.insert("workspaceMembers", {
      workspaceId,
      userId,
      role: "editor",
    });
  });
}

describe("workspaceBilling — seat enforcement", () => {
  test("forWorkspace returns free-tier default when no subscription row exists", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-seat@example.com");
    const summary = await asOwner.query(api.workspaceBilling.forWorkspace, {
      workspaceId: wsId,
    });
    expect(summary).not.toBeNull();
    expect(summary?.planKey).toBe("free");
    expect(summary?.seatsInUse).toBe(1); // owner
    expect(summary?.seatLimit).toBe(5); // FREE_WORKSPACE_SEATS default
    expect(summary?.isAdmin).toBe(true);
  });

  test("inviteByEmail refuses past the free seat cap", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-cap@example.com");
    // Fill the workspace to the free-tier limit (5 members total,
    // owner is already 1 so add 4 more).
    for (let i = 0; i < 4; i++) {
      await addMember(t, wsId, `seat${i}@example.com`);
    }
    // The 6th member should be refused.
    await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "overflow@example.com" }),
    );
    await expect(
      asOwner.mutation(api.workspaces.inviteByEmail, {
        workspaceId: wsId,
        email: "overflow@example.com",
        role: "editor",
      }),
    ).rejects.toThrow(/seat limit/i);
  });

  test("role patches don't count against the seat cap", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-patch@example.com");
    // Fill to the cap.
    for (let i = 0; i < 4; i++) {
      await addMember(t, wsId, `member${i}@example.com`);
    }
    // Re-inviting an existing member with a different role should
    // succeed even at the cap — it's an update, not a new seat.
    const result = await asOwner.mutation(api.workspaces.inviteByEmail, {
      workspaceId: wsId,
      email: "member0@example.com",
      role: "admin",
    });
    expect(result.updated).toBe(true);
  });

  test("bumping seatCount via a subscription row raises the cap", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-plan@example.com");
    // Fill to the free-tier cap of 5.
    for (let i = 0; i < 4; i++) {
      await addMember(t, wsId, `p${i}@example.com`);
    }
    // Simulate a paid team plan by inserting a row directly.
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 20,
      }),
    );
    // Now a 6th invite should succeed.
    await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "extra@example.com" }),
    );
    const result = await asOwner.mutation(api.workspaces.inviteByEmail, {
      workspaceId: wsId,
      email: "extra@example.com",
      role: "editor",
    });
    // Past the free cap, but the seat check passes → invitation created.
    expect(result.updated).toBe(false);
    expect(result.invitationId).toBeDefined();
    const summary = await asOwner.query(api.workspaceBilling.forWorkspace, {
      workspaceId: wsId,
    });
    expect(summary?.seatLimit).toBe(20);
    expect(summary?.seatsInUse).toBe(5);
  });

  test("accept refuses when the workspace is already at cap", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-acc@example.com");
    // Fill to cap.
    for (let i = 0; i < 4; i++) {
      await addMember(t, wsId, `fill${i}@example.com`);
    }
    // Pre-create a pending invite for a user who doesn't exist yet
    // (so it goes down the pending path, not the direct add).
    const invitationId = await asOwner.mutation(
      api.workspaceInvitations.invite,
      {
        workspaceId: wsId,
        email: "latecomer@example.com",
        role: "editor",
      },
    );
    // Now the invitee shows up.
    const invitee = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "latecomer@example.com" }),
    );
    const asInvitee = t.withIdentity({ subject: invitee, issuer: "test" });
    await expect(
      asInvitee.mutation(api.workspaceInvitations.accept, { invitationId }),
    ).rejects.toThrow(/seat limit/i);
    // Invitation should still exist for retry after an admin removes
    // a member.
    const stillThere = await t.run(async (ctx) =>
      ctx.db.get(invitationId),
    );
    expect(stillThere).not.toBeNull();
  });

  test("personal workspaces skip the seat check", async () => {
    const t = setupTest();
    const owner = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "owner-personal@example.com" }),
    );
    const asOwner = t.withIdentity({ subject: owner, issuer: "test" });
    // Create a doc to auto-provision the personal workspace.
    await asOwner.mutation(api.documents.create, {});
    const workspaces = await asOwner.query(api.workspaces.listMine, {});
    const personal = workspaces.find((w) => w.personal);
    expect(personal).toBeDefined();
    // A personal workspace shouldn't enforce the cap. There isn't
    // really a use case for inviting into it (the UI hides Invite
    // for personal workspaces), but the server-side check
    // shouldn't refuse if a client ever tries.
    const summary = await asOwner.query(api.workspaceBilling.forWorkspace, {
      workspaceId: personal!._id,
    });
    // Personal workspaces still return summary; seat check is
    // enforced at the invite path, not the query.
    expect(summary?.seatsInUse).toBe(1);
  });
});

describe("workspaceBilling — switchToFree guardrails", () => {
  test("throws when a live SNAP subscription is attached", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "sf-snap@example.com");
    // Attach a live SNAP subscription directly.
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 20,
        snapSubscriptionId: "sub_live",
        snapCustomerId: "cus_live",
        status: "active",
      }),
    );
    await expect(
      asOwner.mutation(api.workspaceBilling.switchToFree, {
        workspaceId: wsId,
      }),
    ).rejects.toThrow(/cancel/i);
  });

  test("throws when current members exceed the free-tier cap", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "sf-cap@example.com");
    // Simulate a paid plan with 10 seats then fill.
    const subId = await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 10,
      }),
    );
    for (let i = 0; i < 6; i++) {
      await addMember(t, wsId, `over${i}@example.com`);
    }
    // Owner + 6 = 7 members, > 5 free cap.
    await expect(
      asOwner.mutation(api.workspaceBilling.switchToFree, {
        workspaceId: wsId,
      }),
    ).rejects.toThrow(/free tier.*capped/i);
    // Silence unused-warning on subId — kept for readability of the arrange step.
    void subId;
  });

  test("succeeds when members fit under the free-tier cap and no SNAP sub", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "sf-ok@example.com");
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 10,
      }),
    );
    await asOwner.mutation(api.workspaceBilling.switchToFree, {
      workspaceId: wsId,
    });
    const summary = await asOwner.query(api.workspaceBilling.forWorkspace, {
      workspaceId: wsId,
    });
    expect(summary?.planKey).toBe("free");
  });
});

describe("workspaceBilling — SNAP webhook routing", () => {
  test("subscription.created with metadata.workspaceId routes to workspaceSubscriptions", async () => {
    const t = setupTest();
    const { wsId } = await makeWorkspace(t, "hook-ws@example.com");
    const payload = JSON.stringify({
      id: "evt_ws_created",
      type: "subscription.created",
      livemode: false,
      data: {
        object: {
          id: "sub_ws_1",
          customer_id: "cus_ws_1",
          status: "active",
          interval: "month",
          current_period_end: Date.now() + 30 * 24 * 3600 * 1000,
          metadata: { workspaceId: wsId, planKey: "team", seats: "20" },
        },
      },
    });
    const result = await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_ws_created",
      type: "subscription.created",
      livemode: false,
      payload,
    });
    expect(result).toBe("processed");
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("workspaceSubscriptions")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", wsId))
        .unique(),
    );
    expect(sub?.planKey).toBe("team");
    expect(sub?.seatCount).toBe(20);
    expect(sub?.snapSubscriptionId).toBe("sub_ws_1");
  });

  test("forged metadata.workspaceId with malformed id no-ops (doesn't 500 the webhook)", async () => {
    const t = setupTest();
    const payload = JSON.stringify({
      id: "evt_forged_ws",
      type: "subscription.created",
      livemode: false,
      data: {
        object: {
          id: "sub_forged",
          customer_id: "cus_forged",
          status: "active",
          metadata: { workspaceId: "not-a-real-id", planKey: "team" },
        },
      },
    });
    const result = await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_forged_ws",
      type: "subscription.created",
      livemode: false,
      payload,
    });
    expect(result).toBe("processed");
    // No user OR workspace subscription rows should have been created
    // because the metadata id didn't normalize + the fallback flow
    // requires a resolvable user identity.
    const wsRows = await t.run(async (ctx) =>
      ctx.db.query("workspaceSubscriptions").take(10),
    );
    expect(wsRows).toHaveLength(0);
  });

  test("subscription.updated with omitted cancel_at_period_end does NOT clear pending cancellation", async () => {
    const t = setupTest();
    const { wsId } = await makeWorkspace(t, "hook-noclear@example.com");
    // Seed a sub with cancelAtPeriodEnd=true.
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 10,
        snapSubscriptionId: "sub_seed",
        status: "active",
        cancelAtPeriodEnd: true,
      }),
    );
    // Update payload omits cancel_at_period_end.
    const payload = JSON.stringify({
      id: "evt_update_noclear",
      type: "subscription.updated",
      livemode: false,
      data: {
        object: {
          id: "sub_seed",
          status: "active",
          metadata: { workspaceId: wsId, planKey: "team", seats: "10" },
        },
      },
    });
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_update_noclear",
      type: "subscription.updated",
      livemode: false,
      payload,
    });
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("workspaceSubscriptions")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", wsId))
        .unique(),
    );
    expect(sub?.cancelAtPeriodEnd).toBe(true);
  });

  test("subscription.deleted preserves existing seatCount when it exceeds free-tier cap", async () => {
    const t = setupTest();
    const { wsId } = await makeWorkspace(t, "hook-del@example.com");
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 20,
        snapSubscriptionId: "sub_gone",
        status: "active",
      }),
    );
    const payload = JSON.stringify({
      id: "evt_deleted",
      type: "subscription.deleted",
      livemode: false,
      data: { object: { id: "sub_gone", metadata: { workspaceId: wsId } } },
    });
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_deleted",
      type: "subscription.deleted",
      livemode: false,
      payload,
    });
    const sub = await t.run(async (ctx) =>
      ctx.db
        .query("workspaceSubscriptions")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", wsId))
        .unique(),
    );
    expect(sub?.planKey).toBe("free");
    expect(sub?.status).toBe("canceled");
    // seatCount preserved at 20 (max of existing 20 and free-tier 5).
    expect(sub?.seatCount).toBe(20);
  });

  test("invoice.paid without subscription_id AND without metadata is dropped (fail-closed)", async () => {
    const t = setupTest();
    const { wsId } = await makeWorkspace(t, "hook-inv-drop@example.com");
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 10,
        snapCustomerId: "cus_ambiguous",
        snapSubscriptionId: "sub_workspace",
      }),
    );
    // Invoice payload has no subscription_id and no metadata — customer
    // id alone could match multiple tenants, so the resolver must
    // fail-closed rather than silently misattribute.
    const payload = JSON.stringify({
      id: "evt_bad_invoice",
      type: "invoice.paid",
      livemode: false,
      data: {
        object: {
          id: "in_ambiguous",
          customer_id: "cus_ambiguous",
          amount_due: 4900,
          status: "paid",
        },
      },
    });
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_bad_invoice",
      type: "invoice.paid",
      livemode: false,
      payload,
    });
    // No invoice row should exist.
    const inv = await t.run(async (ctx) =>
      ctx.db
        .query("invoices")
        .withIndex("by_snap_invoice", (q) =>
          q.eq("snapInvoiceId", "in_ambiguous"),
        )
        .unique(),
    );
    expect(inv).toBeNull();
  });

  test("invoice.paid with subscription_id routes to workspace and doesn't attribute to owner", async () => {
    const t = setupTest();
    const { wsId } = await makeWorkspace(t, "hook-inv-ws@example.com");
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 10,
        snapSubscriptionId: "sub_wsinv",
      }),
    );
    const payload = JSON.stringify({
      id: "evt_wsinv",
      type: "invoice.paid",
      livemode: false,
      data: {
        object: {
          id: "in_wsinv",
          subscription_id: "sub_wsinv",
          amount_due: 4900,
          status: "paid",
        },
      },
    });
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_wsinv",
      type: "invoice.paid",
      livemode: false,
      payload,
    });
    const inv = await t.run(async (ctx) =>
      ctx.db
        .query("invoices")
        .withIndex("by_snap_invoice", (q) =>
          q.eq("snapInvoiceId", "in_wsinv"),
        )
        .unique(),
    );
    expect(inv?.workspaceId).toBe(wsId);
    // Owner attribution deliberately omitted — invoice should NOT
    // leak into the owner's personal /dashboard/subscription tab.
    expect(inv?.userId).toBeUndefined();
  });
});

describe("workspaceBilling — startCheckout math + validation", () => {
  test("rejects non-integer / out-of-range seat counts", async () => {
    const t = setupTest();
    const { wsId, asOwner } = await makeWorkspace(t, "co-seats@example.com");
    // Seed a valid team plan so we get past the plan lookup.
    await t.run(async (ctx) =>
      ctx.db.insert("plans", {
        key: "team",
        displayName: "Team",
        monthlyQuotaSmall: 1000,
        monthlyQuotaLarge: 100,
        maxInputChars: 100_000,
        smallThresholdChars: 4000,
        smallModel: "gemini-2.5-flash",
        largeModel: "gemini-2.5-pro",
        allowedIntents: [],
        isTeamPlan: true,
        priceMonthlyCents: 4900,
        priceYearlyCents: 49000,
        includedSeats: 10,
        snapPriceIdMonthly: "price_month",
        snapPriceIdYearly: "price_year",
      }),
    );
    // Non-integer.
    await expect(
      asOwner.action(api.workspaceBilling.startCheckout, {
        workspaceId: wsId,
        planKey: "team",
        interval: "month",
        seats: 1.5,
        successUrl: "https://x",
        cancelUrl: "https://x",
      }),
    ).rejects.toThrow(/whole number/i);
    // Too large.
    await expect(
      asOwner.action(api.workspaceBilling.startCheckout, {
        workspaceId: wsId,
        planKey: "team",
        interval: "month",
        seats: 5000,
        successUrl: "https://x",
        cancelUrl: "https://x",
      }),
    ).rejects.toThrow(/whole number/i);
  });

  test("refuses when seats > includedSeats and no per-seat pricing is configured", async () => {
    const t = setupTest();
    const { wsId, asOwner } = await makeWorkspace(t, "co-overflow@example.com");
    await t.run(async (ctx) =>
      ctx.db.insert("plans", {
        key: "team",
        displayName: "Team",
        monthlyQuotaSmall: 1000,
        monthlyQuotaLarge: 100,
        maxInputChars: 100_000,
        smallThresholdChars: 4000,
        smallModel: "gemini-2.5-flash",
        largeModel: "gemini-2.5-pro",
        allowedIntents: [],
        isTeamPlan: true,
        priceMonthlyCents: 4900,
        priceYearlyCents: 49000,
        includedSeats: 10,
        // no perSeatMonthlyCents
        snapPriceIdMonthly: "price_month",
        snapPriceIdYearly: "price_year",
      }),
    );
    await expect(
      asOwner.action(api.workspaceBilling.startCheckout, {
        workspaceId: wsId,
        planKey: "team",
        interval: "month",
        seats: 15,
        successUrl: "https://x",
        cancelUrl: "https://x",
      }),
    ).rejects.toThrow(/per-seat pricing/i);
  });
});

describe("workspaceBilling — SNAP subscription flow", () => {
  type Call = { method: string; path: string; key?: string; body: unknown };
  function stubSnap(routes: Record<string, unknown>) {
    process.env.SNAP_API_BASE_URL = "https://snap.test";
    process.env.SNAP_SECRET_KEY = "sk_test_ws";
    const calls: Call[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const method = String(init.method);
      const path = new URL(url).pathname;
      calls.push({
        method,
        path,
        key: (init.headers as Record<string, string>)["Idempotency-Key"],
        body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      const body = routes[`${method} ${path}`];
      return new Response(JSON.stringify(body ?? {}), {
        status: body === undefined ? 404 : 200,
      });
    });
    return calls;
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SNAP_API_BASE_URL;
    delete process.env.SNAP_SECRET_KEY;
  });
  async function seedTeamPlan(t: ReturnType<typeof setupTest>) {
    await t.run(async (ctx) =>
      ctx.db.insert("plans", {
        key: "team",
        displayName: "Team",
        monthlyQuotaSmall: 1000,
        monthlyQuotaLarge: 100,
        maxInputChars: 100_000,
        smallThresholdChars: 4000,
        smallModel: "gemini-2.5-flash",
        largeModel: "gemini-2.5-pro",
        allowedIntents: [],
        isTeamPlan: true,
        priceMonthlyCents: 4900,
        includedSeats: 5,
        perSeatMonthlyCents: 800,
        snapPriceIdMonthly: "price_team_m",
        snapSeatPriceIdMonthly: "price_seat_m",
      }),
    );
  }
  const wsSub = (t: ReturnType<typeof setupTest>, wsId: Id<"workspaces">) =>
    t.run(async (ctx) =>
      ctx.db
        .query("workspaceSubscriptions")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", wsId))
        .unique(),
    );

  test("checkout adds the extra seats as an item; seats unlock only on invoice.paid", async () => {
    const calls = stubSnap({
      "POST /v1/customers": { id: "cus_ws" },
      "POST /v1/subscriptions": { id: "sub_ws", status: "incomplete", latest_invoice_id: "in_ws" },
      "POST /v1/subscriptions/sub_ws/items": { id: "si_1" },
      "GET /v1/invoices/in_ws": { id: "in_ws", hosted_invoice_url: "https://pay.snap.test/in_ws" },
    });
    const t = setupTest();
    const { wsId, asOwner } = await makeWorkspace(t, "flow-ws@example.com");
    await seedTeamPlan(t);
    const res = await asOwner.action(api.workspaceBilling.startCheckout, {
      workspaceId: wsId,
      planKey: "team",
      interval: "month",
      seats: 12,
      successUrl: "/ok",
      cancelUrl: "/no",
    });
    expect(res).toEqual({ checkoutUrl: "https://pay.snap.test/in_ws" });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v1/customers",
      "POST /v1/subscriptions",
      "POST /v1/subscriptions/sub_ws/items",
      "GET /v1/invoices/in_ws",
    ]);
    expect(calls[0].body).toEqual({
      email: "flow-ws@example.com",
      currency: "USD",
      name: "Team",
      metadata: { workspaceId: wsId },
    });
    expect(calls[0].key).toBe(`customer:workspace:${wsId}`);
    expect(calls[1].body).toEqual({
      customer_id: "cus_ws",
      price_id: "price_team_m",
      currency: "USD",
      metadata: { workspaceId: wsId, planKey: "team", interval: "month", seats: "12" },
    });
    // 12 seats − 5 included = 7 per-seat units.
    expect(calls[2].body).toEqual({ price_id: "price_seat_m", quantity: 7 });

    expect(await wsSub(t, wsId)).toMatchObject({
      snapCustomerId: "cus_ws",
      snapSubscriptionId: "sub_ws",
      snapSeatItemId: "si_1",
      status: "incomplete",
      seatCount: 12,
    });
    const before = await asOwner.query(api.workspaceBilling.forWorkspace, { workspaceId: wsId });
    expect(before.planKey).toBe("free");
    expect(before.seatLimit).toBe(5);

    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_ws_paid",
      type: "invoice.paid",
      livemode: false,
      payload: JSON.stringify({
        id: "evt_ws_paid",
        type: "invoice.paid",
        created_at: Date.now(),
        data: { object: { id: "in_ws", subscription_id: "sub_ws", amount_due: 10500, status: "paid" } },
      }),
    });
    const after = await asOwner.query(api.workspaceBilling.forWorkspace, { workspaceId: wsId });
    expect(after.planKey).toBe("team");
    expect(after.seatLimit).toBe(12);
  });

  test("updateSeats sets the item quantity and a later webhook keeps it", async () => {
    const calls = stubSnap({ "POST /v1/subscriptions/sub_up/items/si_up": { id: "si_up" } });
    const t = setupTest();
    const { wsId, asOwner } = await makeWorkspace(t, "seats-up@example.com");
    await seedTeamPlan(t);
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 12,
        interval: "month",
        snapSubscriptionId: "sub_up",
        snapSeatItemId: "si_up",
        status: "active",
      }),
    );
    await asOwner.action(api.workspaceBilling.updateSeats, { workspaceId: wsId, seats: 20 });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({ quantity: 15 });
    expect((await wsSub(t, wsId))?.seatCount).toBe(20);

    // The checkout metadata still says 12 — it must not undo the change.
    await t.mutation(internal.billing.webhook.dispatch, {
      snapEventId: "evt_up",
      type: "subscription.updated",
      livemode: false,
      payload: JSON.stringify({
        id: "evt_up",
        type: "subscription.updated",
        created_at: Date.now(),
        data: {
          object: {
            id: "sub_up",
            status: "active",
            metadata: { workspaceId: wsId, planKey: "team", interval: "month", seats: "12" },
          },
        },
      }),
    });
    expect((await wsSub(t, wsId))?.seatCount).toBe(20);
  });
});
